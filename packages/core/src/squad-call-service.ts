import { randomUUID } from 'node:crypto'
import { canDelegate, callerReadOnly, handedOutMode, headline, type DelegationMode, MAX_OPEN_HANDED_OUT, ChatPermissionMode, checkSquadMessage, recentlyDoneTeam, squadCallOpen, squadCallState, squadFollowUpMessage, squadMemberOwnMode, squadTeamModes, workingMode, type AgentKind, type Conversation, type DelegationQuota, type Squad, type SquadCall, type SquadCallTarget, type SquadMessageBlocker, type SquadRun } from '@antumi/protocol'
import type { AgentProfileService } from './agent-profile-service'
import { requirePickedMode } from './agent-profile-service'
import type { ConversationService } from './conversation-service'
import type { DelegationResultSource } from './delegation-delivery-service'
import { committedHead, describeWorktreeOutcome, readWorktreeOutcome } from './delegation-worktree'
import { findProject, sameProject, unknownProject } from './project-choice'
import { Rejection } from './rejection'
import type { SquadCallStore } from './squad-call-store'
import type { SquadService } from './squad-service'
import type { TaskService } from './task-service'
import { gitTopLevel } from './workspace'

type Member = Squad['members'][number]
// Leave to bypass goes with a team in the mode that allows everything, or one with a developer the
// user set to it.
const bypassing = (squad: Squad, mode: ChatPermissionMode) => mode === 'bypass'
  || squad.members.some((member) => member.id !== squad.leaderId && member.capability === 'develop' && workingMode(squadMemberOwnMode(member) ?? '') === 'bypass')
const MESSAGE_BLOCKED: Record<SquadMessageBlocker, string> = {
  gone: '团队任务已删除，后续要求请重新委派',
  cancelled: '团队任务已取消，不能接着做；还要做就重新委派，指令里带上原来的结论和分支',
  failed: '团队没有启动成功，请按失败原因处理后重新委派',
  'not-started': '团队还没开始，或队长还没收到最初的指令，请等它开始后再发',
  finishing: '团队正在交回这一版，结果会自动送来，看过后再发',
  undelivered: '团队刚交回的结果你还没看到，先看结果再发后续要求'
}
type Options = {
  changed(call: SquadCall): void
  quota(member: Member): DelegationQuota
  disabled(): readonly AgentKind[]
  trust(paths: string[]): Promise<unknown>
  // What else the conversation handed out and has open (its tasks), counted against the same limit.
  openElsewhere?(id: string): number
}

// A chat's request becomes an ordinary task; SquadService remains the sole team scheduler.
export class SquadCallService {
  private chain: Promise<unknown> = Promise.resolve()
  private readonly starting = new Set<string>()
  private scheduled = false
  private closed = false
  // Who of each open call's team was last said to wait on the user, so a change that leaves the
  // call's state as it was is still told. None known reads as nobody: a restart re-tells nothing.
  private readonly told = new Map<string, string>()
  constructor(private readonly store: SquadCallStore, private readonly tasks: TaskService, private readonly squads: SquadService,
    private readonly chats: ConversationService, private readonly profiles: AgentProfileService, private readonly options: Options) {}
  snapshot(taskId: string): Squad | null { return this.store.forTask(taskId)?.squad ?? null }
  // The conversation that handed the task to its team; null for a task no conversation did.
  callerOf(taskId: string): string | null { return this.store.forTask(taskId)?.parentId ?? null }
  // The conversation whose team this one works in, its leader's or a member's; null for any other.
  handedOutBy(conversation: Pick<Conversation, 'taskId' | 'squadRunId'>): string | null {
    const taskId = conversation.squadRunId ? this.squads.runOf(conversation.squadRunId)?.taskId : conversation.taskId
    return taskId ? this.callerOf(taskId) : null
  }
  // Whether a team the conversation called waits on the user: an approval or a question in its
  // leader's or a member's conversation, as a delegated member's or a handed-out task's counts.
  ownerWaits(callerId: string): boolean {
    return this.store.list(callerId).some((call) => this.waitingIn(call).length > 0)
  }
  private latestRun(call: SquadCall): SquadRun | null {
    try { return this.squads.runs(call.taskId)[0] ?? null } catch { return null }
  }
  // The team's conversations that wait on the user now, by the member each is: its leader's, then
  // its members' in the order their work began. None once the call is over.
  private waitingIn(call: SquadCall): NonNullable<SquadCall['waiting']> {
    if (!squadCallOpen(call)) return []
    const run = this.latestRun(call)
    if (!run || run.state === 'review' || run.state === 'cancelled') return []
    const seats = [
      ...(run.leaderConversationId ? [{ conversationId: run.leaderConversationId, memberId: call.squad.leaderId }] : []),
      ...run.works.flatMap((work) => work.conversationId ? [{ conversationId: work.conversationId, memberId: work.memberId }] : [])
    ]
    const asking = (id: string) => { try { return this.chats.get(id).chat?.turn === 'awaiting' } catch { return false } }
    return seats.filter((seat, index) => seats.findIndex((each) => each.conversationId === seat.conversationId) === index && asking(seat.conversationId))
  }
  // A call as clients read it, with who of its team waits on the user. Members its leader added to
  // the run come after the team's own: clients look up in call.squad who is asking.
  private described(call: SquadCall): SquadCall {
    const waiting = this.waitingIn(call)
    if (squadCallOpen(call)) this.told.set(call.id, JSON.stringify(waiting))
    else this.told.delete(call.id)
    const added = waiting.length ? this.latestRun(call)?.squad.members.filter((member) => !call.squad.members.some((each) => each.id === member.id)) : null
    return { ...call, waiting, ...(added?.length ? { squad: { ...call.squad, members: [...call.squad.members, ...added] } } : {}) }
  }
  starts(taskId: string): ReadonlyMap<string, string> {
    return new Map(this.store.forTask(taskId)?.sources.flatMap((source) => source.base ? [[source.path, source.base] as const] : []) ?? [])
  }
  brief(taskId: string): string {
    return this.store.forTask(taskId)
      ? '\n此任务来自主会话的团队委派。请派开发成员完成必要验证并把任务改动提交到各自任务分支，之后才可提交成果；不要 push、合并或切换分支。主会话收到结果后负责合并和重新验证。'
      : ''
  }
  memberAllowed(member: Member): void {
    if (this.options.disabled().includes(member.agent)) throw new Rejection('agent-disabled', '成员使用的外部智能体已停用')
    if (this.options.quota(member).state === 'exhausted') throw new Rejection('agent-quota-exhausted', `${member.name} 的额度已用完，请改派其他成员或等待额度恢复`)
  }
  private eligible(parent: Conversation): boolean {
    return canDelegate(parent, Boolean(parent.taskId && this.tasks.get(parent.taskId).squadId), parent.profile ? this.profiles.saved(parent.profile.id) : null)
  }
  // agent: the one about to take the conversation over, by default the one it has.
  targets(id: string, agent?: AgentKind): SquadCallTarget[] {
    const saved = this.chats.get(id)
    const parent = agent ? { ...saved, agent } : saved
    if (!this.eligible(parent)) return []
    return this.targetsFor({ ...parent, profile: this.profiles.callerProfile(parent) }, this.chats.allowsBypass(id))
  }
  draftTargets({ profileId, permissionMode, allowBypass = false }: { profileId?: string; permissionMode?: ChatPermissionMode; allowBypass?: boolean }): SquadCallTarget[] {
    const profile = profileId ? this.profiles.get(profileId) : null
    return this.targetsFor({ profile, workspaceReadOnly: profile?.capability === 'readOnly', chatOptions: { permissionMode: permissionMode ?? null, model: null, effort: null } }, allowBypass)
  }
  private targetsFor(parent: Pick<Conversation, 'profile' | 'workspaceReadOnly' | 'planOnly' | 'chatOptions'>, allowBypass: boolean): SquadCallTarget[] {
    return this.squads.list().filter((squad) => squad.archivedAt === null && (!parent.profile || parent.profile.callableSquads.includes(squad.id))).map((saved) => {
      let squad = saved
      let reason: string | null = null
      try { squad = this.squads.resolve(saved) } catch (error) { reason = error instanceof Error ? error.message : String(error) }
      if (callerReadOnly(parent)) reason = '当前会话只能规划或读取，不能启动开发团队'
      if (squad.members.some((member) => this.options.disabled().includes(member.agent))) reason = '团队成员使用的外部智能体已停用'
      // Its developers need not share a mode: each takes this one as far as its agent goes, or keeps its own.
      const mode = ChatPermissionMode.parse(handedOutMode({ caller: parent.chatOptions?.permissionMode, allowsBypass: allowBypass, offered: squadTeamModes(allowBypass) }))
      const quotas = squad.members.map((member) => ({ memberId: member.id, quota: this.options.quota(member) }))
      if (quotas.find((entry) => entry.memberId === squad.leaderId)?.quota.state === 'exhausted') reason = '队长的额度已用完'
      return { squad, reason, permissionMode: reason ? null : mode, quotas }
    })
  }
  openCallsUsingProfile(profileId: string, parents: ReadonlySet<string>): SquadCall[] {
    return this.store.list().filter((call) => squadCallOpen(call) &&
      (parents.has(call.parentId) || call.squad.members.some((member) => member.profileId === profileId)))
  }

  list(id: string, read = false): SquadCall[] {
    this.chats.get(id)
    if (read) for (const call of this.store.list(id)) if (call.deliveredVersion < call.version) this.patch(call.id, { deliveredVersion: call.version })
    return this.store.list(id).map((call) => this.described(call))
  }
  // review: those whose work is back for the user to accept.
  summary(id: string): { open: number; awaiting: number; review: number } {
    const all = this.store.list(id)
    const calls = all.filter(squadCallOpen)
    return { open: calls.length, awaiting: calls.filter((call) => call.state === 'awaiting' || call.state === 'paused').length, review: all.filter((call) => squadCallState(call) === 'review').length }
  }
  // picked: the mode the caller names for the team, never wider than its own (handedOutMode).
  // projects: optional subset of the caller's writable projects; omitted uses all writable projects.
  async dispatch(id: string, squadId: string, instruction: string, ref: string, images: string[] = [], picked?: DelegationMode, projects?: readonly string[]): Promise<SquadCall> {
    return this.serially(async () => {
      if (this.closed) throw new Rejection('core-stopping')
      const existing = this.store.list(id).find((call) => call.ref === ref)
      if (existing) {
        const current = existing.sources.filter((source) => !source.reference).map((source) => source.path)
        const wanted = projects && [...new Set(await Promise.all(projects.map((project) => findProject(current, project))))]
        const sameProjects = !wanted || JSON.stringify(wanted) === JSON.stringify(current)
        if (existing.squad.id !== squadId || existing.instruction !== instruction.trim() || JSON.stringify(existing.images) !== JSON.stringify(images) || !sameProjects) {
          throw new Rejection('invalid-params', '调用引用已经用于其他团队工作')
        }
        return existing
      }
      const parent = this.chats.get(id)
      const parentAllowsBypass = this.chats.allowsBypass(id)
      requirePickedMode(picked, parent, parentAllowsBypass)
      const target = this.targets(id).find((entry) => entry.squad.id === squadId)
      if (!target || target.reason || !target.permissionMode) throw new Rejection('squad-call-forbidden', target?.reason ?? '当前会话不能调用这个团队')
      const permissionMode = picked ? ChatPermissionMode.parse(handedOutMode({ picked, caller: parent.chatOptions?.permissionMode, allowsBypass: parentAllowsBypass, offered: squadTeamModes(parentAllowsBypass) })) : target.permissionMode
      if (this.openCount(id) >= MAX_OPEN_HANDED_OUT) throw new Rejection('agent-call-limit', '请先等待已有委派完成')
      const reference = parent.referencePaths ?? []
      const allWritable = parent.projectPaths.filter((source) => !reference.some((refPath) => sameProject(refPath, source)))
      const writable = await this.writableOf(allWritable, reference, projects)
      const roots = new Set<string>()
      const sources: SquadCall['sources'] = []
      for (const source of writable) {
        const root = await gitTopLevel(source)
        if (!root) throw new Rejection('worktree-not-git', `${source} 不是 Git 项目，不能创建独立团队工作区`)
        if (roots.has(root)) throw new Rejection('repo-duplicate', '多个可写目录指向同一 Git 仓库')
        roots.add(root)
        sources.push({ path: source, base: await committedHead(source), reference: false })
      }
      for (const source of reference) sources.push({ path: source, base: null, reference: true })
      await this.options.trust(writable)
      const at = Date.now()
      const call: SquadCall = { id: randomUUID(), parentId: id, taskId: randomUUID(), ref, squad: target.squad,
        instruction: instruction.trim(), images, sources, permissionMode, allowBypass: parentAllowsBypass && bypassing(target.squad, permissionMode), ...(picked ? { pickedMode: picked } : {}),
        runId: null, state: 'queued', result: null, error: null, version: 0, deliveredVersion: 0, outcomes: [], createdAt: at, updatedAt: at }
      await this.tasks.createLinkedTask({
        title: headline(call.instruction).slice(0, 100) || call.squad.name, details: call.instruction, agent: call.squad.members.find((member) => member.id === call.squad.leaderId)!.agent,
        squadId: call.squad.id, images, repos: call.sources.map((source) => ({ path: source.path, worktreePath: null, branch: null, startRef: null, start: null, reference: source.reference }))
      }, this.store.link(call))
      this.options.changed(call)
      this.tick()
      return call
    })
  }
  // Those the user accepted lately, for the caller's note of what it handed out.
  recentlyDone(id: string): SquadCall[] {
    const now = Date.now()
    return this.store.list(id).filter((call) => recentlyDoneTeam(call, now))
  }
  // A follow-up on the same work, taken up by the team's leader where it left off. Not in the chain
  // calls start in: bringing the leader back may take a while, and the run has its own.
  async message(id: string, callId: string, text: string): Promise<SquadCall> {
    if (this.closed) throw new Rejection('core-stopping')
    const call = this.store.get(callId)
    if (call.parentId !== id) throw new Rejection('squad-call-forbidden', '这个团队不是当前会话委派的')
    const task = this.tasks.find(call.taskId)
    const run = task ? this.squads.runs(call.taskId)[0] ?? null : null
    const blocker = checkSquadMessage(call, task, run)
    if (blocker || !run) throw new Rejection(`squad-call-message-${blocker ?? 'not-started'}`, MESSAGE_BLOCKED[blocker ?? 'not-started'])
    // Going on never widens what the user allows the caller now.
    const parent = this.chats.get(id)
    const profile = this.profiles.callerProfile(parent)
    if (parent.archivedAt != null || !this.eligible(parent) || (profile && !profile.callableSquads.includes(call.squad.id))) throw new Rejection('squad-call-forbidden', '当前会话不能调用这个团队')
    if (callerReadOnly(parent)) throw new Rejection('squad-call-forbidden', '当前会话只能规划或读取，不能让开发团队接着做')
    if (!squadCallOpen(call) && this.openCount(id) >= MAX_OPEN_HANDED_OUT) throw new Rejection('agent-call-limit', '请先等待已有委派完成')
    this.memberAllowed(run.squad.members.find((member) => member.id === run.squad.leaderId)!)
    await this.followParent(call, run, true)
    await this.squads.followUp(run.id, squadFollowUpMessage(text), `squad-call:${call.id}#${randomUUID()}`)
    await this.serially(() => this.advance())
    return this.described(this.store.get(call.id))
  }
  private openCount(id: string): number {
    return this.store.list(id).filter(squadCallOpen).length + this.profiles.calls(id).filter((call) => ['queued', 'starting', 'running', 'awaiting'].includes(call.state)).length + (this.options.openElsewhere?.(id) ?? 0)
  }
  async cancel(id: string, callId: string): Promise<SquadCall> {
    const call = this.store.get(callId)
    if (call.parentId !== id) throw new Rejection('squad-call-forbidden')
    await this.tasks.cancel(call.taskId, '主会话取消了团队调用')
    return this.patch(call.id, { state: 'cancelled', version: call.version + 1, error: '团队任务已取消' })
  }
  async beforeStart(taskId: string): Promise<void> {
    const call = this.store.forTask(taskId)
    if (!call) return
    this.memberAllowed(call.squad.members.find((member) => member.id === call.squad.leaderId)!)
    const task = this.tasks.get(call.taskId)
    for (const source of call.sources.filter((entry) => !entry.reference && !task.repos.find((repo) => repo.path === entry.path)?.worktreePath)) {
      if (await committedHead(source.path) !== source.base) throw new Rejection('squad-source-changed', `${source.path} 的提交已改变，请重新发起团队调用`)
    }
  }
  async beforeFinish(run: SquadRun): Promise<void> {
    const call = this.store.forTask(run.taskId)
    if (!call) return
    const outcomes = await this.outcomes(call)
    if (outcomes.some((entry) => entry.outcome.error || entry.outcome.changes !== 0 || entry.outcome.branch !== entry.branch)) {
      throw new Rejection('squad-work-uncommitted', '工作区尚未提交、分支已改变或 Git 状态无法确认，请派开发成员处理后再提交成果')
    }
  }
  deliverySource(): DelegationResultSource {
    return {
      name: 'squad', parents: () => [...new Set(this.store.list().filter((call) => squadCallOpen(call) || call.version > call.deliveredVersion).map((call) => call.parentId))],
      pending: (id) => this.store.list(id).filter((call) => call.version > call.deliveredVersion).map((call) => ({
        source: 'squad', key: call.id, version: call.version,
        body: { kind: 'squad', callId: call.id, name: call.squad.name, state: squadCallState(call), result: call.result, error: call.error,
          taskId: call.taskId, runId: call.runId, version: call.version, outcomes: call.outcomes }
      })),
      acknowledge: (entries) => { for (const entry of entries) { const call = this.store.get(entry.key); if (entry.version > call.deliveredVersion) this.patch(call.id, { deliveredVersion: entry.version }) } },
      active: (id) => this.store.list(id).some((call) => ['queued', 'starting', 'running'].includes(call.state)),
      writing: () => false
    }
  }
  tick(): void {
    if (this.closed || this.scheduled) return
    this.scheduled = true
    setImmediate(() => {
      this.scheduled = false
      if (this.closed) return
      void this.serially(() => this.advance()).catch((error: unknown) => console.error('[antumi-core] team call failed', error))
    })
  }
  async reconcile(): Promise<void> {
    for (const call of this.store.list().filter((entry) => entry.state === 'starting')) {
      const task = this.tasks.list().find((entry) => entry.id === call.taskId)
      if (task?.status === 'pending' && !this.squads.runs(task.id).length) this.patch(call.id, { state: 'queued' })
    }
    await this.serially(() => this.advance())
  }
  async close(): Promise<void> { if (this.closed) return; this.closed = true; await this.chain.catch(() => {}); this.store.close() }
  private async outcomes(call: SquadCall): Promise<SquadCall['outcomes']> {
    const task = this.tasks.get(call.taskId)
    return Promise.all(task.repos.filter((repo) => !repo.reference).map(async (repo) => {
      const source = call.sources.find((entry) => entry.path === repo.path)
      if (!repo.worktreePath || !repo.branch || !source?.base) throw new Rejection('squad-workspace-missing', '团队工作区或固定起点已丢失')
      return { source: repo.path, dir: repo.worktreePath, branch: repo.branch, base: source.base, outcome: await readWorktreeOutcome(repo.worktreePath, source.base) }
    }))
  }
  private async advance(): Promise<void> {
    const tasks = new Map(this.tasks.list().map((task) => [task.id, task]))
    for (const call of this.store.list()) {
      if (this.starting.has(call.id)) continue
      const task = tasks.get(call.taskId)
      if (!task) { if (call.error !== '团队任务已删除') this.patch(call.id, { state: 'failed', error: '团队任务已删除', version: call.version + 1 }); continue }
      const run = this.squads.runs(task.id)[0]
      if (task.status === 'done') {
        // Accepting an existing hand-back needs no second delivery. A manual close after
        // continuing the team must not send the previous turn's summary or commits again.
        if (call.state === 'review' && !call.completed) this.patch(call.id, { completed: true })
        else if (squadCallOpen(call)) this.patch(call.id, {
          state: 'review', completed: true, result: '用户已将团队任务标为完成。', outcomes: [], error: null, version: call.version + 1
        })
        continue
      }
      if (task.status === 'abandoned') { if (call.state !== 'cancelled') this.patch(call.id, { state: 'cancelled', version: call.version + 1 }); continue }
      if (run) {
        if (run.state === 'running' || run.state === 'paused') {
          // Not awaited: the run's chain may be busy starting a member, and calls must not wait on it.
          void this.followParent(call, run).catch((error: unknown) => console.error('[antumi-core] following the calling conversation\'s mode failed', error))
        }
        if (run.state === 'cancelled') { if (call.state !== 'cancelled') this.patch(call.id, { state: 'cancelled', version: call.version + 1 }); continue }
        if (run.state === 'review' && (call.state !== 'review' || call.runId !== run.id)) {
          const outcomes = await this.outcomes(call)
          const result = [run.summary, ...outcomes.map((entry) => describeWorktreeOutcome(entry.branch, entry.outcome))].filter(Boolean).join('\n\n')
          this.patch(call.id, { state: 'review', runId: run.id, result, error: null, outcomes, version: call.version + 1 })
        } else if (run.state === 'running') {
          const state = this.squads.awaiting(task.id) ? 'awaiting' : 'running'
          if (call.state !== state || call.runId !== run.id) this.patch(call.id, { state, runId: run.id, error: null })
          // Another of its team came to wait, or one went on, the call's state as it was.
          else if ((this.told.get(call.id) ?? '[]') !== JSON.stringify(this.waitingIn(call))) this.options.changed(this.described(call))
        } else if (run.state === 'paused' && call.state !== 'paused') this.patch(call.id, { state: 'paused', runId: run.id })
        continue
      }
      if (call.state !== 'queued') continue
      const leader = call.squad.members.find((member) => member.id === call.squad.leaderId)!
      if (!this.chats.capacityAvailable(leader.agent)) continue
      this.starting.add(call.id)
      this.patch(call.id, { state: 'starting' })
      void this.start(call).catch((error: unknown) => {
        if (this.closed) return
        const message = error instanceof Error ? error.message : String(error)
        const current = this.store.get(call.id)
        this.patch(call.id, { state: 'failed', error: message, version: current.version + 1 })
      }).finally(() => { this.starting.delete(call.id); this.tick() })
    }
  }
  private async start(call: SquadCall): Promise<void> {
    let permissionMode = call.permissionMode
    let allowBypass = call.allowBypass
    const parent = this.chats.listAll().find((entry) => entry.id === call.parentId)
    if (parent && parent.archivedAt == null) {
      if (callerReadOnly(parent)) throw new Rejection('squad-call-forbidden', '主会话现在只允许读取，不能启动开发团队')
      allowBypass = this.chats.allowsBypass(parent.id)
      permissionMode = ChatPermissionMode.parse(handedOutMode({ picked: call.pickedMode, caller: parent.chatOptions?.permissionMode, allowsBypass: allowBypass, offered: squadTeamModes(allowBypass) }))
    }
    allowBypass = allowBypass && bypassing(call.squad, permissionMode)
    this.patch(call.id, { permissionMode, allowBypass })
    await this.squads.start(call.taskId, allowBypass, { permissionMode }, call.squad.id)
  }
  // The team works on in the mode its conversation is switched to, picked as when it was called:
  // the one its caller named while the conversation's is no narrower. A mode set on the run itself
  // stands until the conversation's changes again, and a developer with a mode of its own keeps it.
  // reopening: a run handed back took no change since, so it takes the mode before it goes on.
  private async followParent(call: SquadCall, run: SquadRun, reopening = false): Promise<void> {
    let parent: Conversation
    try { parent = this.chats.get(call.parentId) } catch { return }
    if (parent.archivedAt != null) return
    const parentAllowsBypass = this.chats.allowsBypass(parent.id)
    const mode = ChatPermissionMode.parse(handedOutMode({ picked: call.pickedMode, caller: parent.chatOptions?.permissionMode, allowsBypass: parentAllowsBypass, offered: squadTeamModes(parentAllowsBypass) }))
    const allowBypass = parentAllowsBypass && bypassing(run.squad, mode)
    if (mode === call.permissionMode && allowBypass === call.allowBypass) return
    // Reopening, one that does not take it is not to go on as if it had.
    if (reopening) await this.squads.setPermissionMode(run.id, mode, allowBypass, true)
    this.patch(call.id, { permissionMode: mode, allowBypass })
    if (!reopening) await this.squads.setPermissionMode(run.id, mode, allowBypass)
  }
  private async writableOf(writable: readonly string[], reference: readonly string[], wanted: readonly string[] | undefined): Promise<string[]> {
    if (!writable.length) throw new Rejection('missing-repo', '请先为会话选择可写的 Git 项目')
    if (!wanted) return [...writable]
    const chosen = new Set<string>()
    for (const each of wanted) {
      const project = await findProject(writable, each)
      if (!project) {
        throw unknownProject('squad-call-project', await findProject(reference, each)
          ? `${each} 是当前会话的只读参考项目，不能作为团队可写项目` : `${each} 不是当前会话的项目`, writable)
      }
      chosen.add(project)
    }
    return [...chosen]
  }
  private patch(id: string, fields: Partial<SquadCall>): SquadCall {
    // Only a hand-back can be accepted: any other state drops the mark.
    const patch = fields.state && fields.state !== 'review' ? { ...fields, completed: undefined } : fields
    const call = this.described(this.store.patch(id, patch)); this.options.changed(call); return call
  }
  private serially<T>(action: () => Promise<T>): Promise<T> {
    const next = this.chain.catch(() => {}).then(action); this.chain = next; return next
  }
}
