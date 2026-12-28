import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryReviews } from './agent-memory-review'
import { AgentMemoryService } from './agent-memory-service'
import { AgentMemoryStore } from './agent-memory-store'
import { AgentProfileService } from './agent-profile-service'
import { AgentProfileStore } from './agent-profile-store'
import { AttachmentStore } from './attachment-store'
import { ChatSettingsStore } from './chat-settings'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { fakeChatDaemon, forgetTestChats } from './fake-chat-agent'
import { GitFavoriteStore } from './git-favorite-store'
import { ProjectRegistry } from './project-registry'
import { createRpcHandlers } from './rpc-handlers'
import type { Connection, RpcHandlers } from './rpc-server'
import { ScheduleService } from './schedule-service'
import { SkillsLibrary } from './skills-library'
import { SourceService } from './source-service'
import { TaskService } from './task-service'
import { TaskStore } from './task-store'
import { UsageLimitResumes } from './usage-limit-resume'
import { WorktreeService } from './worktree-service'

// The four asks a conversation's skill card makes, as core answers them: the fixed ask sent on as the user would,
// what a conversation read from outside together with the skill the library holds under a name, and the text read
// back after the user confirmed it.

const attachmentsAt = (root: string): AttachmentStore => {
  const dir = path.join(root, 'attachments')
  mkdirSync(dir, { recursive: true })
  return new AttachmentStore(dir)
}

describe('skills RPC', () => {
  let root: string
  let tasks: TaskStore
  let store: ConversationStore
  let projects: ProjectRegistry
  let favorites: GitFavoriteStore
  let profileStore: AgentProfileStore
  let memoryStore: AgentMemoryStore
  let daemon: ReturnType<typeof fakeChatDaemon>
  let conversations: ConversationService
  let library: SkillsLibrary
  let agents: AgentProfileService
  let memories: AgentMemoryService
  let limits: UsageLimitResumes
  let schedules: ScheduleService

  const connection: Connection = {
    attached: new Set(), watching: new Set(), browsing: new Set(), wiring: new Set(), usageKinds: new Set(),
    notify() {}, onClose: () => () => {}
  }

  // What a conversation's agent was written, and what its turn holds back: both read as the text a message carries,
  // so an ask a test looks for is found however many frames or stages it was written over.
  const said = (id: string): string =>
    daemon.written(conversations.get(id).sessionId!).map((frame) => JSON.stringify(frame)).join('\n')
  const queued = (id: string): string =>
    conversations.chatPage(id).items.filter((item) => item.kind === 'state')
      .flatMap((item) => item.queue.map((each) => each.text)).join('\n')

  // The graph these four asks are answered with, over the library and the memory store this test holds. An option
  // passed as null is what a machine with neither does, which is what every other collaborator is passed as.
  function handlers(deps: { skills?: SkillsLibrary | null; memories?: AgentMemoryService | null; automatic?: object } = {}): RpcHandlers {
    const skills = 'skills' in deps ? deps.skills ?? undefined : library
    const memory = 'memories' in deps ? deps.memories ?? undefined : memories
    const worktreesRoot = path.join(root, 'worktrees')
    const attachments = attachmentsAt(root)
    const taskService = new TaskService(tasks, projects, worktreesRoot, () => {}, attachments, conversations)
    const worktrees = new WorktreeService(worktreesRoot, taskService, () => {})
    const sources = new SourceService([], undefined!, undefined!, undefined!, taskService, tasks, attachments, undefined!)
    if (deps.automatic) Object.assign(sources, { automatic: deps.automatic })
    return createRpcHandlers(
      taskService,                                        // service
      conversations,                                        // conversations
      projects,                                               // projects
      favorites,                                              // gitFavorites
      daemon,                                                 // sessions
      undefined!,                                             // usage
      sources,                                                  // sources
      { store: attachments, uploads: undefined! },           // attachments
      undefined!,                                             // terminals
      worktrees,                                              // worktrees
      undefined!,                                             // browser
      undefined!,                                             // awake
      undefined!,                                             // terminalCommands
      limits,                                                 // limits
      undefined!,                                             // runs
      undefined!,                                             // turns
      new ChatSettingsStore(path.join(root, 'settings.json'), () => {}), // chatSettings
      undefined!,                                             // environment
      schedules,                                              // schedules
      undefined!,                                             // chatCommands
      undefined!,                                             // routines
      undefined!,                                             // discussions
      undefined!,                                             // wire
      () => {},                                                // gitChanged
      undefined,                                                // squads
      undefined,                                                // todos
      undefined,                                                // plugins
      skills,                                                   // skills
      undefined,                                                // mcpServers
      undefined,                                                // smallModels
      undefined,                                                // projectConfigs
      undefined,                                                // modelProviders
      undefined,                                                // sessionImports
      undefined,                                                // accounts
      undefined,                                                // cliMaintenance
      undefined,                                                // analytics
      undefined,                                                // automation
      undefined,                                                // pets
      undefined,                                                // projectStar
      agents,                                                   // profiles
      undefined,                                                // bookmarks
      undefined,                                                // browserHistory
      undefined,                                                // sourceUpdates
      undefined,                                                // pullRequestStore
      undefined,                                                // browserSites
      undefined,                                                // mobile
      undefined,                                                // channels
      undefined,                                                // squadCalls
      undefined,                                                // writeback
      undefined,                                                // agentProxy
      undefined,                                                // wechat
      memory,                                                   // memories
      undefined,                                                // danmakuCorpus
      undefined,                                                // workbuddyPlugins
      undefined,                                                // discussionPresets
      undefined,                                                // taskCalls
      undefined,                                                // codingRules
      undefined,                                                // configTransfer
      undefined,                                                // pluginParts
      undefined                                                 // webhooks
    )
  }

  // A skill the library already holds, so an ask has a name and a description to offer for updating.
  async function seed(name: string, description: string, body = 'Run the tests first.'): Promise<void> {
    await library.saveLearned({ text: `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`, conversationId: randomUUID() })
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-skills-rpc-'))
    const database = path.join(root, 'antumi.db')
    tasks = new TaskStore(database)
    store = new ConversationStore(database)
    projects = new ProjectRegistry(database)
    favorites = new GitFavoriteStore(database)
    profileStore = new AgentProfileStore(database)
    memoryStore = new AgentMemoryStore(database)
    daemon = fakeChatDaemon()
    conversations = new ConversationService(store, daemon, path.join(root, 'sessions'), () => {}, projects, attachmentsAt(root))
    // What the fake daemon's output reaches, the way a running app wires it.
    daemon.deliver = (event) => {
      if (event.event === 'data') conversations.handleData(event)
      else if (event.event === 'exit') conversations.handleExit(event.sessionId, event.exitCode)
      else conversations.handleStderr(event.sessionId, event.data)
    }
    library = new SkillsLibrary(path.join(root, 'home', 'skills'), () => {}, { allowFileUrls: true })
    agents = new AgentProfileService(profileStore, conversations, { profile() {}, call() {} })
    memories = new AgentMemoryService(memoryStore, {
      chats: conversations, profiles: agents,
      taskFromOutside: () => false, squadRun: () => null, teamCaller: () => null, changed() {}
    })
    schedules = new ScheduleService(database, {
      tasks: { get: () => null, scheduleBlocker: () => null, start: async () => { throw new Error('unexpected task') }, resumeChat: async () => { throw new Error('unexpected task') } },
      conversations, usage: { list: () => [], refresh: async () => [] }, mode: () => 'acceptEdits', emit() {}, limitChanged() {},
      routines: { pass: async () => {}, get: () => null, pickAgent: () => 'codex', runChanged() {} }
    })
    limits = new UsageLimitResumes(schedules, conversations, { list: () => [] }, () => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    forgetTestChats(conversations)
    await schedules.stop()
    tasks.close()
    projects.close()
    favorites.close()
    profileStore.close()
    memoryStore.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })

  describe('skills.summarizeConversation', () => {
    it('sends the fixed ask on as the user would, naming what the library already holds, and starts no memory review', async () => {
      await seed('notes', 'Takes notes.')
      const review = vi.spyOn(AgentMemoryReviews.prototype, 'userSaid')
      const chat = await conversations.create('claude', [])

      expect(await handlers()['skills.summarizeConversation']({ id: chat.id }, connection)).toEqual({ ok: true })

      // The ask is the fixed prompt, and the skill already held is named with what it says it is for.
      expect(said(chat.id)).toContain('请把当前会话里值得复用的经验总结成一个 Agent Skill')
      expect(said(chat.id)).toContain('- notes：Takes notes.')
      expect(said(chat.id)).toContain('技能内容使用当前会话的语言来写')
      // The fixed ask is never what a memory review is built from, however much of the conversation it repeats.
      expect(review).not.toHaveBeenCalled()
    })

    it('names nothing already held while the library holds no learned skill', async () => {
      const chat = await conversations.create('claude', [])
      await handlers()['skills.summarizeConversation']({ id: chat.id }, connection)
      expect(said(chat.id)).toContain('- （还没有学到的技能）')
    })

    it('leaves a running turn alone and queues the ask behind it, as a message of the user would', async () => {
      daemon.reply = () => {}
      const chat = await conversations.create('claude', [])
      await conversations.send(chat.id, 'first', [], false, false, 'first')
      await handlers()['skills.summarizeConversation']({ id: chat.id }, connection)
      // Queued rather than sent, because a turn of the agent's own is still running.
      expect(queued(chat.id)).toContain('请把当前会话里值得复用的经验总结成一个 Agent Skill')
    })

    it('refuses a helper, a conversation of a chat platform, one that is gone and a machine without a library', async () => {
      const parent = await conversations.create('claude', [])
      const helper = randomUUID()
      store.create('claude', root, [root], helper, {}, null, null, null, parent.id)
      await expect(handlers()['skills.summarizeConversation']({ id: helper }, connection))
        .rejects.toMatchObject({ reason: 'skills-summarize-unavailable' })

      const channel = await conversations.create('claude', [])
      store.setChannel(channel.id, { channelId: randomUUID(), platform: 'slack', asker: 'u-1', place: 'p-1' })
      await expect(handlers()['skills.summarizeConversation']({ id: channel.id }, connection))
        .rejects.toMatchObject({ reason: 'channel-managed' })

      await expect(handlers()['skills.summarizeConversation']({ id: randomUUID() }, connection))
        .rejects.toMatchObject({ reason: 'conversation-not-found' })

      const chat = await conversations.create('claude', [])
      await expect(handlers({ skills: null, memories: null })['skills.summarizeConversation']({ id: chat.id }, connection))
        .rejects.toMatchObject({ reason: 'skills-unavailable' })
    })
  })

  describe('conversations.send', () => {
    it('takes a run core stopped over before the message reaches its agent', async () => {
      const chat = await conversations.create('claude', [])
      const seen: string[] = []
      const mark = (name: string) => (id: string) => { seen.push(`${name}:${said(id).includes('why did it stop')}`) }
      const automatic = { userResuming: mark('resuming'), takeover: mark('takeover'), beforeUserReply: () => undefined, setRepairStarter() {} }
      await handlers({ automatic })['conversations.send']({ id: chat.id, text: 'why did it stop', images: [], queue: false, steer: false, references: [] }, connection)
      expect(seen).toEqual(['resuming:false', 'takeover:true'])
    })
  })

  describe('skills.learnedContext', () => {
    it('says what the library holds under the name, and nothing about a name it does not hold', async () => {
      await seed('notes', 'Takes notes.')
      const chat = await conversations.create('claude', [])
      const rpc = handlers()

      expect(await rpc['skills.learnedContext']({ id: chat.id }, connection)).toEqual({ outside: false, existing: null })

      const named = await rpc['skills.learnedContext']({ id: chat.id, name: 'notes' }, connection)
      expect(named).toMatchObject({ outside: false })
      expect(named.existing).toMatchObject({ id: 'learned-notes' })
      expect(named.existing?.text).toContain('description: Takes notes.')

      // A name the library does not hold has no text to read back.
      expect(await rpc['skills.learnedContext']({ id: chat.id, name: 'absent' }, connection)).toMatchObject({ existing: null })
    })

    it('tells a conversation that was handed outside text that it was', async () => {
      const chat = await conversations.create('claude', [])
      const rpc = handlers()
      expect(await rpc['skills.learnedContext']({ id: chat.id }, connection)).toMatchObject({ outside: false })
      memories.readOutside(chat.id)
      expect(await rpc['skills.learnedContext']({ id: chat.id }, connection)).toMatchObject({ outside: true })
    })

    it('refuses a conversation that is gone, and a machine without a library', async () => {
      await expect(handlers()['skills.learnedContext']({ id: randomUUID() }, connection))
        .rejects.toMatchObject({ reason: 'conversation-not-found' })
      const chat = await conversations.create('claude', [])
      // A name is what asks the library for its text, and a machine with no library has none to ask.
      await expect(handlers({ skills: null, memories: null })['skills.learnedContext']({ id: chat.id, name: 'notes' }, connection))
        .rejects.toMatchObject({ reason: 'skills-unavailable' })
    })
  })

  describe('skills.saveLearned and skills.readLearned', () => {
    // A skill as the library holds it: the text the user confirmed, with no line ending after it.
    const skill = (description: string, body = 'Run the tests first.'): string =>
      `---\nname: notes\ndescription: ${description}\n---\n${body}`

    it('writes what the user confirmed and reads it back', async () => {
      const chat = await conversations.create('claude', [])
      const rpc = handlers()

      const saved = await rpc['skills.saveLearned']({ text: skill('Takes notes.'), conversationId: chat.id }, connection)
      expect(saved).toMatchObject({ id: 'learned-notes', source: { kind: 'conversation', conversationId: chat.id } })
      expect(library.learnedSkills()).toEqual([{ name: 'notes', description: 'Takes notes.' }])

      expect(await rpc['skills.readLearned']({ id: saved.id }, connection)).toEqual({ text: skill('Takes notes.') })
      // Reading it back by name finds the text the library now holds under it.
      expect((await rpc['skills.learnedContext']({ id: chat.id, name: 'notes' }, connection)).existing?.text).toContain('description: Takes notes.')
    })

    it('writes over a skill the library already holds under that name when the user edits it', async () => {
      await seed('notes', 'Takes notes.')
      const chat = await conversations.create('claude', [])
      const rpc = handlers()
      const text = skill('Takes notes and screenshots.', 'Run the tests, then commit.')

      const saved = await rpc['skills.saveLearned']({ text, id: 'learned-notes' }, connection)
      expect(saved).toMatchObject({ id: 'learned-notes' })
      expect(library.learnedSkills()).toEqual([{ name: 'notes', description: 'Takes notes and screenshots.' }])
      expect(await rpc['skills.readLearned']({ id: saved.id }, connection)).toEqual({ text })
    })

    it('refuses a repository that holds no conversation behind it, and one that is not there', async () => {
      const chat = await conversations.create('claude', [])
      const rpc = handlers()
      // An imported folder is a repository with no conversation behind it, so its text is not one to read back.
      const folder = path.join(root, 'upstream', 'notes')
      mkdirSync(folder, { recursive: true })
      writeFileSync(path.join(folder, 'SKILL.md'), skill('Takes notes.', 'Do it.'))
      const installed = await rpc['skills.importFolder']({ path: folder }, connection)
      expect(installed.id).toBeTruthy()
      await expect(rpc['skills.readLearned']({ id: installed.id }, connection))
        .rejects.toMatchObject({ reason: 'skills-not-learned' })
      await expect(rpc['skills.readLearned']({ id: randomUUID() }, connection))
        .rejects.toMatchObject({ reason: 'skills-unknown' })
    })

    it('refuses a conversation that is gone, and text the library will not take', async () => {
      const rpc = handlers()
      await expect(rpc['skills.saveLearned']({ text: skill('Takes notes.', 'Do it.'), conversationId: randomUUID() }, connection))
        .rejects.toMatchObject({ reason: 'conversation-not-found' })
      await expect(rpc['skills.saveLearned']({ text: '# 先跑测试' }, connection))
        .rejects.toMatchObject({ reason: 'skills-no-frontmatter' })
      await expect(rpc['skills.saveLearned']({ text: '---\nname: Notes\ndescription: Takes notes.\n---\nDo it.' }, connection))
        .rejects.toMatchObject({ reason: 'skills-invalid-name' })
    })
  })
})