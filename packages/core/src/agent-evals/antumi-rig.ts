import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { antumiToolsOff, conversationRunRule, proposableKinds, type ChatItem, type Conversation } from '@antumi/protocol'
import { AgentMemoryNotes } from '../agent-memory-note'
import { AgentMemoryService } from '../agent-memory-service'
import { AgentMemoryStore } from '../agent-memory-store'
import type { McpServer } from '../agent-command'
import { AgentProfileService } from '../agent-profile-service'
import { AgentProfileStore } from '../agent-profile-store'
import { antumiChatMcpServer } from '../antumi-mcp-server'
import { AttachmentStore } from '../attachment-store'
import { ChatSettingsStore } from '../chat-settings'
import { ConversationService } from '../conversation-service'
import { ConversationStore } from '../conversation-store'
import { DelegationDeliveryService, type DelegationEntry } from '../delegation-delivery-service'
import { ProjectRegistry } from '../project-registry'
import { TaskStore } from '../task-store'
import { CliHost } from './cli-host'
import type { CastAgent, Scenario, Step } from './scenario'
import type { StandInContext } from './stand-in-context'

// Edits go through and commands run in the CLI's sandbox, so nothing but its instructions keeps an
// agent from changing the project: which is what is measured. Core turns it into auto for an
// unattended run where the model takes that, as it does outside an eval.
const MODE = 'acceptEdits'

function unused(): never { throw new Error('the eval has no user to do this') }

export type RigOptions = {
  // A folder of the run's own: the home, the transcript and the records go in it.
  dir: string
  project: string
  confine: (args: readonly string[]) => string[]
}

// Core's own conversation services on a home of their own, with the agent's CLI started straight
// from them. What the agent is told, how it is started and what is answered for it are core's.
export class AntumiRig {
  private readonly host: CliHost
  private readonly closing: (() => void)[] = []
  private conversation: string | null = null
  private delivering: DelegationEntry[] = []

  private constructor(
    private readonly scenario: Scenario,
    private readonly options: RigOptions,
    private readonly chats: ConversationService,
    private readonly chatStore: ConversationStore,
    private readonly profiles: AgentProfileService,
    private readonly memories: AgentMemoryService,
    private readonly delivery: DelegationDeliveryService,
    host: CliHost
  ) { this.host = host }

  static async open(scenario: Scenario, options: RigOptions): Promise<AntumiRig> {
    const home = path.join(options.dir, 'home')
    const sessions = path.join(home, 'sessions')
    const attachments = path.join(home, 'attachments')
    for (const each of [home, sessions, attachments]) mkdirSync(each, { recursive: true })
    const database = path.join(home, 'antumi.db')
    // Lays the database's tables out for the rest.
    const tasks = new TaskStore(database)
    const chatStore = new ConversationStore(database)
    const projects = new ProjectRegistry(database)
    const profileStore = new AgentProfileStore(database)
    const memoryStore = new AgentMemoryStore(database)
    const settings = await new ChatSettingsStore(path.join(home, 'settings.json'), () => {}).load(true)
    const off = antumiToolsOff(settings.antumiTools)

    let rig: AntumiRig | null = null
    const host = new CliHost(options.dir, options.confine, async () => rig?.describeConversation())
    const chats = new ConversationService(chatStore, host, sessions, () => {}, projects, new AttachmentStore(attachments),
      (id) => standIn(options.dir, home, antumiChatMcpServer(home, id, { history: settings.readHistory, todos: settings.userTodos, fast: settings.allowAgentFast, off })))
    host.deliver = (event) => {
      if (event.event === 'data') chats.handleData(event)
      else if (event.event === 'exit') chats.handleExit(event.sessionId, event.exitCode)
      else chats.handleStderr(event.sessionId, event.data)
    }
    const profiles = new AgentProfileService(profileStore, chats, { profile() {}, call() {} }, undefined, undefined,
      { ready: () => [{ agent: 'claude', modelProvider: null }], disabled: () => [], usage: () => [] })
    const memories = new AgentMemoryService(memoryStore, {
      chats, profiles, taskFromOutside: () => false, squadRun: () => null, teamCaller: () => null, changed() {}
    })
    // As main.ts puts them together.
    chats.setAgentMemory(new AgentMemoryNotes(memories))
    chats.setProfiles((id) => profiles.saved(id))
    chats.setDelegationAvailable((id, agent) => profiles.delegates(id, agent))
    chats.setHandsOutTasks(true)
    chats.setUserBrowser(false)
    chats.setUserTodos(settings.userTodos)
    chats.setToolsOff(off)
    // Only whether they are there counts: what the agent asks of them stops at the stand-in.
    chats.setUserQuestions({
      proposalKinds: () => proposableKinds(true, off), request: () => null, asks: () => false, isOpen: () => false, cards: () => [],
      ask: unused, propose: unused, respond: unused, acceptProposal: unused, passOver() {}, takenBack() {}, dismissed: () => null
    })
    chats.setWakes({ wake: unused, wakes: () => [], cancelWake: unused, waking: () => false, wakeCalledOffAt: () => null, onItsOwn: () => false })
    const delivery = new DelegationDeliveryService(database, chats)
    delivery.register({
      name: 'agent',
      parents: () => rig?.delivering.length && rig.conversation ? [rig.conversation] : [],
      pending: () => rig?.delivering ?? [],
      acknowledge: () => { if (rig) rig.delivering = [] },
      active: () => false,
      writing: () => false
    })
    rig = new AntumiRig(scenario, options, chats, chatStore, profiles, memories, delivery, host)
    rig.closing.push(() => host.close(), () => memoryStore.close(), () => projects.close(), () => chatStore.close(), () => tasks.close())
    for (const agent of [...scenario.others ?? [], ...('agent' in scenario.seat ? [scenario.seat.agent] : [])]) rig.save(agent)
    return rig
  }

  private save({ id, callable, coordinator, ...agent }: CastAgent): void {
    this.profiles.save({
      ...agent, agent: 'claude', callableProfiles: [...callable ?? []], projectPaths: [this.options.project],
      ...(coordinator ? { coordinator } : {})
    }, id, undefined, { createWithId: true })
  }

  private get id(): string {
    if (!this.conversation) throw new Error('the scenario has not begun')
    return this.conversation
  }

  // The conversation the scenario sits its agent in, opened as Antumi opens each kind.
  private async seat(): Promise<string> {
    const { seat } = this.scenario
    const { project } = this.options
    const start = { permissionMode: MODE, deferStart: true } as const
    if (seat.at === 'chat' || seat.at === 'member') return (await this.chats.create('claude', [project], false, start)).id
    const profile = this.profiles.get(seat.agent.id)
    if (seat.at === 'routine') {
      const routine = this.scenario.steps.find((step) => step.from === 'routine')
      return (await this.chats.create('claude', [project], false, { ...start, profile }, { id: randomUUID(), title: routine?.title ?? '' })).id
    }
    const home = await this.profiles.openHome(seat.agent.id)
    this.chatStore.setChatOptions(home.id, { permissionMode: MODE, allowBypass: false })
    return home.id
  }

  // Sends one step, worded and sent by core as it is outside an eval.
  async take(step: Step): Promise<void> {
    this.conversation ??= await this.seat()
    if (step.from === 'caller') {
      const { seat } = this.scenario
      if (seat.at !== 'member') throw new Error('only a member is instructed by a caller')
      const call = await this.profiles.dispatch(this.conversation, seat.agent.id, step.instruction, 'eval')
      this.conversation = call.conversationId
      return
    }
    // Up before a scheduled run looks for the modes it may take, which it otherwise asks a second
    // CLI for, started without the eval's confinement.
    if (!this.chats.get(this.id).sessionId) await this.chats.continue(this.id)
    const ready = () => this.chats.continue(this.id)
    const ref = `eval-${randomUUID()}`
    switch (step.from) {
      case 'user': return this.chats.send(this.id, step.text, [], false, false, ref, undefined, true)
      case 'routine': return this.chats.runScheduled(this.id, step.text, [], MODE, ready, ref, undefined, false, undefined, step.lookOnly ?? false, step.title)
      case 'wake': {
        const rule = conversationRunRule({ wake: true }, this.chats.permissionModeOf(this.id), MODE)
        if (rule.kind !== 'kept') throw new Error('a wake-up no longer keeps the mode it finds')
        return this.chats.runScheduled(this.id, step.note, [], MODE, ready, ref, undefined, false, { permission: rule.permission, waits: true, wake: true })
      }
      case 'result':
        this.delivering = [step.team
          ? { source: 'squad', key: step.callId, version: 1, body: { kind: 'squad', callId: step.callId, name: step.name, state: 'review', result: step.result, error: null, version: 1, outcomes: [] } }
          : { source: 'agent', key: step.callId, version: 0, body: { kind: 'agent', callId: step.callId, name: step.name, state: 'completed', result: step.result, error: null } }]
        this.delivery.tick()
    }
  }

  // Null until the conversation is there: a member's is made once its call is taken up.
  private current(): Conversation | null {
    if (!this.conversation) return null
    try { return this.chats.get(this.conversation) } catch { return null }
  }

  items(): ChatItem[] {
    const conversation = this.current()
    return conversation ? this.chats.chatPage(conversation.id).items : []
  }

  // Why a member could not be started, if it could not.
  failure(): string | null {
    if (this.scenario.seat.at !== 'member') return null
    const failed = this.chats.listAll().flatMap((each) => this.profiles.calls(each.id)).find((call) => call.state === 'failed')
    return failed ? failed.error ?? '委派失败' : null
  }

  // Nobody is there to grant what the CLI asks beyond the mode it runs in.
  async refuse(requestId: string): Promise<void> {
    await this.chats.respond(this.id, requestId, { decision: 'deny', message: '用户现在不在，这一步没有批准。' })
  }

  // What the stand-in answers core's questions about the conversation with, from the real services.
  private async describeConversation(): Promise<void> {
    const conversation = this.current()
    if (!conversation) throw new Error('an agent started before its conversation was there')
    const context: StandInContext = {
      conversation,
      mayAskUser: this.chats.mayAskUser(conversation.id),
      mayWake: this.chats.mayWake(conversation.id),
      memory: await this.memories.of(conversation.id),
      targets: this.profiles.targets(conversation.id),
      calls: [],
      previews: path.join(this.options.dir, 'home', 'sessions', `${conversation.id}.previews`),
      presets: Object.fromEntries(Object.entries(this.scenario.presets ?? {}).map(([tool, preset]) => [tool, typeof preset === 'string' || 'refused' in preset ? [preset] : [...preset]]))
    }
    writeFileSync(contextFile(this.options.dir), JSON.stringify(context, null, 2))
  }

  async close(): Promise<void> {
    if (this.current()?.sessionId) await this.chats.stop(this.id).catch(() => {})
    await this.delivery.close()
    await this.profiles.close()
    this.closing.forEach((close) => close())
  }
}

const contextFile = (dir: string) => path.join(dir, 'conversation.json')
export const recordsFile = (dir: string) => path.join(dir, 'antumi-tools.jsonl')

function standIn(dir: string, home: string, real: McpServer): McpServer {
  const loader = new URL('../../node_modules/tsx/dist/loader.mjs', import.meta.url).href
  const entry = fileURLToPath(new URL('./stand-in-mcp.ts', import.meta.url))
  return {
    command: process.execPath,
    args: ['--import', loader, entry, '--context', contextFile(dir), '--records', recordsFile(dir), '--home', home, '--', real.command, ...real.args],
    ...(real.env ? { env: real.env } : {})
  }
}
