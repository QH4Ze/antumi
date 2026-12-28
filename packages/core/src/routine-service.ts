import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import {
  AGENT_KINDS,
  agentDescriptor,
  checkRoutineProfile,
  isValidSchedule,
  latestOccurrenceAtOrBefore,
  nextOccurrence,
  pausesForFailures,
  pausesForPrecheck,
  precheckFolder,
  rankAgents,
  ROUTINE_PAUSED_BY_FAILURES,
  ROUTINE_PAUSED_BY_PRECHECK,
  handedOnResult,
  routineRunVerdict,
  routineProfileRun,
  Routine,
  RoutineConversationMode,
  RoutineHandoff,
  RoutinePrecheck,
  RoutineSchedule,
  RoutineTarget,
  runExcerpt,
  takesWork,
  type AgentKind,
  type AgentProfile,
  type RoutineProfileBlocker,
  type AgentUsage,
  type ChatItem,
  type Conversation,
  type RoutineFields,
  type RoutineRunNote,
  CRON_PREVIEW_COUNT,
  type CronPreview,
  type RoutineSummary,
  type ScheduledRun,
  type Squad,
  type Task,
  type UnattendedMode,
  isUserQuestion,
  isScheduleOpen,
  isWake,
  leftOpen
} from '@antumi/protocol'
import { adapterOf, checkUnattended } from './agents'
import { turnReply, turnReplyItem } from './chat-items'
import type { ConversationService } from './conversation-service'
import { Rejection } from './rejection'
import type { PrecheckOutcome } from './routine-precheck'
import type { ScheduleService } from './schedule-service'
import type { TaskCreationLink } from './task-store'
import type { MadeLink } from './agent-profile-store'

const SELECT = `SELECT id, title, enabled, schedule, target, handoff, next_run_at AS nextRunAt, last_fired_at AS lastFiredAt,
  conversation_mode AS conversationMode, conversation_id AS conversationId, paused_reason AS pausedReason, patrol, precheck, created_at AS createdAt, updated_at AS updatedAt FROM routines`
// How far back a routine's history is read for failures in a row: far more than pausing takes.
const FAILURE_HISTORY = 50

type Row = Omit<Routine, 'unread' | 'lastRun'>

// Why a routine cannot run the agent it names, as the user is told.
const PROFILE_BLOCKED: Record<RoutineProfileBlocker, string> = {
  'profile-not-found': '这个智能体已经不存在',
  'profile-archived': '这个智能体已归档',
  'profile-for-channels': '这个智能体只在聊天平台上回答，不能由例程运行',
  'agent-unattended-unsupported': '这个智能体用的外部智能体不支持无人值守运行',
  'routine-home-unsupported': '还不能把定时任务发到智能体的常驻会话'
}

export type RoutineDeps = {
  schedules: Pick<ScheduleService,
    'insertRoutineRun' | 'recordSkippedRun' | 'hasBlockingRun' | 'unfinishedRoutineRuns' | 'runsFor' | 'lastRunFor' | 'unreadCount'
    | 'markFinished' | 'markSeen' | 'markConversationSeen' | 'markAllSeen' | 'cancelRoutineRuns' | 'deleteRoutineRuns' | 'runNow' | 'openFor' | 'find' | 'routineRunForTurn' | 'routineRunsIn' | 'reopenAwaiting' | 'saidNothing' | 'speakUp' | 'registerHandoff' | 'unregisterHandoff' | 'handoffLink' | 'pendingHandoffs' | 'registerHomeNote' | 'settleHomeNote' | 'pendingHomeNotes' | 'runForLimit' | 'wakesFor' | 'wakeForTurn' | 'kick'>
  conversations: Pick<ConversationService, 'get' | 'chatPage' | 'clearRoutine' | 'listAll' | 'agentIdle' | 'turnReply' | 'turnQuiet' | 'activeTurnRef' | 'sourceDeliveryReceipt'>
  usage: { list(): AgentUsage[] }
  // The saved agents a routine may run, each as it is now; without them no routine runs one.
  // home: whether an agent has a home conversation a run can be sent into.
  profiles?: { saved(id: string): AgentProfile | null; home?: boolean }
  // Where a completed run is handed on to (Routine.handoff): the task its result makes and the mode
  // an unattended start of it goes in, and the teams it may name. Without them a handoff is skipped
  // and its target is not checked as it is saved.
  tasks?: {
    create(fields: { title: string; details: string; repos: string[]; agent?: AgentKind; squadId?: string; profileId?: string }, link?: TaskCreationLink): Task
    start(id: string, unattended: UnattendedMode): Promise<Task>
    // The task was made of what the run's conversation came to; said before it starts.
    handedOn?(conversationId: string, taskId: string): void
  }
  unattendedMode?: () => UnattendedMode
  // Puts how a run came out into the home conversation of the agent it ran as, where it has one now
  // (RoutineProfileTarget.noteHome).
  noteHome?: (profileId: string, note: RoutineRunNote) => void
  squads?: { get(id: string): Squad | null }
  // The tasks and teams a conversation handed out: which one a task's or a team's conversation
  // works for, and whether any of a conversation's waits on the user. A run waits on them as on its members.
  handedOut?: { by(conversation: Conversation): string | null; ownerWaits(callerId: string): boolean }
  // Whether a run's agent left the user a question nobody has answered (ask_user), or a proposal
  // nobody has dealt with; proposals false: a question alone, which the run's work waits on.
  asks?: (runId: string, proposals?: boolean) => boolean
  // What the user said to such questions, by the message each goes as, and the run a message of
  // theirs answered so.
  followUps?: (runId: string) => { ref: string; delivered: boolean }[]
  answered?: (ref: string) => string | null
  // Runs a routine's precheck in a folder (runPrecheck).
  precheck: (precheck: RoutinePrecheck, folder: string, signal: AbortSignal) => Promise<PrecheckOutcome>
  emit: (routines: Routine[]) => void
}

// Only a routine that runs a saved agent is one's patrol; the mark goes once it runs a bare agent.
function patrols(patrol: boolean | undefined, target: RoutineTarget): boolean {
  return patrol === true && target.kind === 'profile'
}

// Whether a reused conversation was launched as the target still reads: the same agent, model and
// projects, or the same saved agent sent the same way. Otherwise a new history starts.
function sameLaunch(before: RoutineTarget, after: RoutineTarget): boolean {
  const samePaths = before.projectPaths.length === after.projectPaths.length && before.projectPaths.every((path, index) => path === after.projectPaths[index])
  if (before.kind === 'profile' || after.kind === 'profile') {
    return before.kind === 'profile' && after.kind === 'profile' && before.profileId === after.profileId && before.into === after.into
      && Boolean(before.readOnly) === Boolean(after.readOnly) && samePaths
  }
  return before.agent === after.agent && before.model === after.model && before.effort === after.effort
    && (before.modelProvider ?? null) === (after.modelProvider ?? null) && samePaths
}

// The phone receives a summary of the latest run and fetches the actual results by page.
export function routineSummary({ id, title, enabled, schedule, nextRunAt, conversationMode, conversationId, lastRun, target, patrol }: Routine): RoutineSummary {
  // Older phones reject a schedule kind they don't know, and no phone shows the schedule.
  const summary = { id, title, enabled, schedule: schedule.kind === 'cron' ? { kind: 'manual' } as const : schedule, nextRunAt, conversationMode, conversationId,
    profileId: target.kind === 'profile' ? target.profileId : null, ...(patrol ? { patrol } : {}) }
  if (!lastRun) return { ...summary, lastRun: null }
  const { result: _result, ...run } = lastRun
  return { ...summary, lastRun: run }
}

const RESULT_CHARS = 4000
const quietTurn = (items: readonly ChatItem[], turn: Pick<ChatItem, 'id' | 'stageId'>): boolean => turnReplyItem(items, turn)?.quiet === true

// Rules that start a run on a schedule. Each time one comes due, a run is made for the latest
// occurrence (a computer that slept through several makes up for one) unless a run of it is
// still at work, which is noted instead; the ScheduleService starts the run when quota allows.
// Each run has its own message ref, even when it shares a conversation with the others (the
// routine's reused one, or an agent's home), and its turn, ending, settles the run: by the turn
// item named after the run's message (or the resume that carried it on after a usage limit), or by
// the agent asking something. Where no turn item comes (the agent was lost with the daemon, the
// resume failed), the run is settled from the conversation's log on the next pass.
// A routine may run a saved agent in place of a bare one. Its run goes as the user holds the agent:
// one held to a mode that asks waits for them where it asks, and while it waits the next occurrence
// is let pass, as it is while a run is at work.
export class RoutineService {
  private readonly db: DatabaseSync
  private pending: ReturnType<typeof setTimeout> | null = null
  // Runs whose handoff has already said why it could not go through (warnHandoff).
  private readonly handoffWarned = new Set<string>()
  // The prechecks at work, by routine: its occurrence stays due until its own is over, so one core
  // stopped in the middle of is run again.
  private readonly prechecks = new Map<string, AbortController>()
  private stopped = false

  constructor(
    file: string,
    private readonly deps: RoutineDeps,
    private readonly now: () => number = Date.now
  ) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL')
  }

  // What is to come is read off the schedule again: the clocks, or the zone, may have changed
  // since it was written. What is overdue stays so, for the pass to make up for.
  start(): void {
    const now = this.now()
    for (const routine of this.rows('WHERE enabled = 1 AND (next_run_at IS NULL OR next_run_at > ?)', now)) {
      const next = nextOccurrence(routine.schedule, now)
      if (next !== routine.nextRunAt) this.write(routine.id, { next_run_at: next })
    }
  }

  stop(): void {
    this.stopped = true
    for (const precheck of this.prechecks.values()) precheck.abort()
    if (this.pending) clearTimeout(this.pending)
    this.db.close()
  }

  list(): Routine[] {
    return this.rows('ORDER BY created_at').map((row) => this.describe(row))
  }

  get(id: string): Routine | null {
    const row = this.rows('WHERE id = ?', id)[0]
    return row ? this.describe(row) : null
  }

  create(fields: RoutineFields, link?: MadeLink): Routine {
    const { title, schedule, target } = this.check(fields)
    const handoff = this.checkHandoff(fields.handoff) ?? null
    const precheck = this.checkPrecheck(fields.precheck, target)
    const enabled = fields.enabled ?? true
    const conversationMode = fields.conversationMode ?? 'new'
    const id = randomUUID()
    const at = this.now()
    const insert = () => {
      this.db.prepare(`INSERT INTO routines (id, title, enabled, schedule, target, handoff, conversation_mode, conversation_id, next_run_at, last_fired_at, patrol, precheck, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`)
        .run(id, title, Number(enabled), JSON.stringify(schedule), JSON.stringify(target), handoff === null ? null : JSON.stringify(handoff), conversationMode,
          conversationMode === 'reuse' ? randomUUID() : null, enabled ? nextOccurrence(schedule, at) : null, Number(patrols(fields.patrol, target)), precheck && JSON.stringify(precheck), at, at)
      link?.(this.db, id)
    }
    this.db.exec('BEGIN')
    try { insert(); this.db.exec('COMMIT') } catch (error) { this.db.exec('ROLLBACK'); throw error }
    this.announce()
    return this.found(id)
  }

  // Why a new one could not be made now, thrown.
  checkNew(fields: RoutineFields): void {
    this.checkPrecheck(fields.precheck, this.check(fields).target)
    this.checkHandoff(fields.handoff)
  }

  // A changed schedule starts over from now; pausing drops the runs still waiting. Pausing or
  // resuming by hand clears why core paused it, and resuming starts the count of failures over.
  update(id: string, patch: Partial<RoutineFields>): Routine {
    const current = this.found(id)
    const conversationMode = patch.conversationMode ?? current.conversationMode ?? 'new'
    const { title, schedule, target } = this.check({ title: current.title, schedule: current.schedule, target: current.target, ...patch }, current.target)
    // A handoff only when the patch names one; the one kept is left as it was, even if its target
    // has since gone, for the run to find that out and skip the handoff.
    const handoff = patch.handoff !== undefined ? this.checkHandoff(patch.handoff) ?? null : current.handoff ?? null
    const precheck = this.checkPrecheck(patch.precheck !== undefined ? patch.precheck : current.precheck, target)
    const enabled = patch.enabled ?? current.enabled
    const before = current.target
    // A tracked conversation was launched with these settings; edits to the prompt or time
    // can keep its context. A different workspace or agent configuration starts a new history.
    const conversationId = conversationMode === 'reuse' ? (sameLaunch(before, target) && current.conversationId) || randomUUID() : null
    const values: Record<string, SQLInputValue> = {
      title, schedule: JSON.stringify(schedule), target: JSON.stringify(target), handoff: handoff === null ? null : JSON.stringify(handoff), enabled: Number(enabled),
      precheck: precheck && JSON.stringify(precheck),
      conversation_mode: conversationMode, conversation_id: conversationId
    }
    if (patch.schedule !== undefined || patch.enabled !== undefined) values.next_run_at = enabled ? nextOccurrence(schedule, this.now()) : null
    if (enabled !== current.enabled) values.paused_reason = null
    if (enabled && !current.enabled) values.resumed_at = this.now()
    values.patrol = Number(patrols(patch.patrol ?? current.patrol, target))
    // What the one at work finds out is no answer to the new one, which the next pass runs.
    if (JSON.stringify(precheck) !== JSON.stringify(current.precheck ?? null) || precheckFolder(before) !== precheckFolder(target)) this.prechecks.get(id)?.abort()
    this.write(id, values)
    if (current.enabled && !enabled) this.deps.schedules.cancelRoutineRuns(id, 'routine-paused')
    this.announce()
    return this.found(id)
  }

  previewCron(expression: string): CronPreview {
    const times: number[] = []
    const checkedAt = this.now()
    let after = checkedAt
    for (let index = 0; index < CRON_PREVIEW_COUNT; index++) {
      const next = nextOccurrence({ kind: 'cron', expression }, after)
      if (next === null) break
      times.push(next)
      after = next
    }
    return { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, checkedAt, times }
  }

  conversationDeleted(id: string): void {
    const routine = this.db.prepare('SELECT id FROM routines WHERE conversation_id = ?').get(id)
    if (!routine) return
    this.write(String(routine.id), { conversation_id: randomUUID() })
    this.announce()
  }

  // Its runs and their history go with it; the conversations they opened stay, as the user's own.
  delete(id: string): void {
    this.found(id)
    this.prechecks.get(id)?.abort()
    this.deps.schedules.cancelRoutineRuns(id, 'routine-not-found')
    this.deps.schedules.deleteRoutineRuns(id)
    this.deps.conversations.clearRoutine(id)
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(id)
    this.announce()
  }

  // Starts a run now, not waiting for the schedule, the precheck, the quota or the agent's other runs, and while
  // it is paused too, as the user asks for this one run; not while a run of it is still at work.
  async runNow(id: string): Promise<ScheduledRun> {
    const routine = this.found(id)
    this.checkProfile(routine)
    const waits = this.waits(routine)
    if (this.previousRunning(routine)) throw new Rejection('previous-running', 'the last run of this routine has not ended')
    if (waits && this.deps.schedules.hasBlockingRun(id, true)) throw new Rejection('previous-awaiting', 'the last run of this routine still waits for the user')
    // A reused chat can be handed to an agent that cannot run with nobody watching. Say so here
    // rather than letting insertRoutineRun throw out of the scheduler.
    const agent = this.agentFor(routine)
    checkUnattended(agent)
    const run = this.deps.schedules.insertRoutineRun(routine, this.now(), agent)
    if (!run) throw new Rejection('schedule-busy', 'a run for this moment already exists')
    this.write(id, { last_fired_at: this.now() })
    return this.deps.schedules.runNow(run.id)
  }

  runs(id: string, before: number | null, limit: number): ScheduledRun[] {
    this.found(id)
    return this.deps.schedules.runsFor(id, before, limit).map((run) => this.shown(run))
  }

  markSeen(runId: string): void {
    this.deps.schedules.markSeen(runId)
  }

  markConversationSeen(id: string): void {
    if (this.deps.schedules.markConversationSeen(id)) this.announce()
  }

  markAllSeen(id: string): void {
    if (this.deps.schedules.markAllSeen(id)) this.announce()
  }

  // Which agent an 'auto' routine's run spends now: the one best spent now (rankAgents), quota
  // about to go unused ahead of quota that keeps. Only an agent whose metered windows Antumi reads
  // and can rank: one paid by whatever provider it is set up with (OpenCode) is picked by name,
  // never by chance, and a reading that is only a wallet (TRAE's) is shown but does not rank it.
  pickAgent(routine: Routine): AgentKind {
    // A saved agent's routine runs on that agent's own; one gone meanwhile fails at its start.
    if (routine.target.kind === 'profile') return this.profile(routine.target.profileId)?.agent ?? 'claude'
    if (routine.target.agent !== 'auto') return routine.target.agent
    const usage = this.deps.usage.list()
    // One that says it is signed out has no quota to run on, however long the others wait.
    const signedOut = (agent: AgentKind) => usage.some((reading) => reading.agent === agent && reading.status === 'signed-out')
    const agents = AGENT_KINDS.filter((agent) => agentDescriptor(agent).capabilities.unattended && agentDescriptor(agent).capabilities.usageRanking === true && adapterOf(agent).usage !== undefined && !signedOut(agent))
    return rankAgents(usage, agents, this.now())[0] ?? 'claude'
  }

  // Called at the start of every scheduler pass: settles what ended without saying so, then
  // makes a run for every routine that has come due.
  async pass(): Promise<void> {
    this.reconcile()
    this.retryHandoffs()
    const now = this.now()
    const due = this.rows('WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at', now).filter((routine) => !this.prechecks.has(routine.id))
    for (const routine of due) {
      if (!isValidSchedule(routine.schedule)) {
        this.write(routine.id, { enabled: 0, next_run_at: null })
        continue
      }
      this.comeDue(routine, latestOccurrenceAtOrBefore(routine.schedule, now) ?? routine.nextRunAt ?? now)
    }
    if (due.length > 0) this.announce()
  }

  // One occurrence: its run made, or let pass and why. One whose precheck has yet to say stays due.
  private comeDue(routine: Row, dueAt: number, prechecked = false): void {
    const now = this.now()
    const described = this.describe(routine)
    const agent = this.agentFor(described)
    // Its agent gone, or no longer one a routine can run: noted once, and the routine paused
    // rather than failing at every occurrence until the user looks. A reused chat follows its
    // current agent, so handing that chat to Cursor (or another agent that cannot run unattended)
    // is the same kind of stop: skip this occurrence and pause, instead of throwing out of the
    // scheduler and taking core down with it.
    const blocker = routine.target.kind === 'profile'
      ? checkRoutineProfile(this.profile(routine.target.profileId), routine.target, this.deps.profiles?.home)
      : agentDescriptor(agent).capabilities.unattended ? null : 'agent-unattended-unsupported'
    if (blocker) {
      this.deps.schedules.recordSkippedRun(described, dueAt, blocker, agent)
      this.write(routine.id, { enabled: 0, next_run_at: null, last_fired_at: now, paused_reason: blocker })
      return
    }
    if (this.previousRunning(described)) this.deps.schedules.recordSkippedRun(described, dueAt, 'previous-running', agent)
    else if (this.waits(described) && this.deps.schedules.hasBlockingRun(routine.id, true)) this.deps.schedules.recordSkippedRun(described, dueAt, 'previous-awaiting', agent)
    else if (routine.precheck && !prechecked) return this.startPrecheck(routine, routine.precheck, dueAt)
    else this.deps.schedules.insertRoutineRun(described, dueAt, agent)
    this.write(routine.id, { next_run_at: nextOccurrence(routine.schedule, now), last_fired_at: now })
  }

  // Beside the pass rather than in it: it may take minutes, and other runs are not to wait for it.
  private startPrecheck(routine: Row, precheck: RoutinePrecheck, dueAt: number): void {
    const abort = new AbortController()
    this.prechecks.set(routine.id, abort)
    void this.deps.precheck(precheck, precheckFolder(routine.target) ?? '', abort.signal).catch((error: unknown): PrecheckOutcome => {
      if (!this.stopped) console.error(`[antumi-core] the precheck of routine ${routine.id} was lost`, error)
      return { kind: 'again' }
    }).then((outcome) => {
      this.prechecks.delete(routine.id)
      if (this.stopped || abort.signal.aborted || outcome.kind === 'again') return
      const current = this.rows('WHERE id = ?', routine.id)[0]
      if (!current) return
      if (outcome.kind === 'passed') this.comeDue(current, dueAt, true)
      else {
        const described = this.describe(current)
        const now = this.now()
        this.deps.schedules.recordSkippedRun(described, dueAt, outcome.reason, this.agentFor(described), outcome.result)
        // The times that came by while it ran are answered by it too.
        this.write(current.id, { next_run_at: nextOccurrence(current.schedule, now), last_fired_at: now })
        if (pausesForPrecheck(current, this.deps.schedules.runsFor(current.id, null, FAILURE_HISTORY), this.resumedAt(current.id))) this.pause(current.id, ROUTINE_PAUSED_BY_PRECHECK)
      }
      this.announce()
      this.deps.schedules.kick()
    }).catch((error: unknown) => console.error(`[antumi-core] routine ${routine.id} could not go on from its precheck`, error))
  }

  // A turn that ended under a scheduled message's name (the run's own, or a resume's) settles the
  // run it was the turn of, unless it ended on the usage limit, which a resume will carry on from.
  // The conversation may be the run's, the routine's reused one or an agent's home, which carries
  // other turns besides.
  observe(conversationId: string, items: readonly ChatItem[]): void {
    for (const item of items) {
      if (item.kind !== 'turn' || !item.id.startsWith('turn:schedule:')) continue
      const limited = items.some((each) => each.kind === 'usageLimit' && !each.rateLimited && each.id === item.id.replace(/^turn:/, 'limit:'))
      if (limited) continue
      const run = this.deps.schedules.routineRunForTurn(conversationId, item.id)
      if (!run) this.wakeEnded(conversationId, item)
      if (!run || (run.finishedAt != null && run.outcome !== 'awaiting')) continue
      // A member it delegated to waits on the user: so does the run, until the member goes on.
      if (this.memberWaits(conversationId)) this.deps.schedules.markFinished(run.id, 'awaiting', item.at)
      else this.finishTurn(run.id, item, this.deps.conversations.turnReply(conversationId, item), this.deps.conversations.turnQuiet(conversationId, item))
    }
    // It may be the one a run waited for to be handed on.
    if (items.some((item) => item.kind === 'turn')) this.retryHandoffs(conversationId)
  }

  // Whether the turn is the run's: named after its message, or a resume that carried it on. A
  // conversation several runs share (the routine's reused one, an agent's home) carries other turns.
  private turnOf(conversationId: string, run: ScheduledRun, item: Pick<ChatItem, 'id'>): boolean {
    return item.id.startsWith('turn:schedule:') && this.deps.schedules.routineRunForTurn(conversationId, item.id)?.id === run.id
  }

  // An agent asking is as far as an unattended run gets: the user should look. In an agent's home
  // the earliest run not settled is the one whose turn it is, or that waits behind the turn asking.
  // A member's request reaches the run of the conversation it works for, which nobody may be watching.
  conversationChanged(conversation: Conversation): void {
    if (conversation.agentCallId && conversation.parentConversationId) this.memberChanged(conversation.parentConversationId)
    const handedOutBy = this.deps.handedOut?.by(conversation)
    if (handedOutBy) this.memberChanged(handedOutBy)
    if (conversation.chat?.turn !== 'awaiting') return
    const ref = conversation.routineId ? this.deps.conversations.activeTurnRef(conversation.id) : null
    const run = conversation.routineId ? (ref ? this.deps.schedules.routineRunForTurn(conversation.id, 'turn:' + ref) : null) : this.deps.schedules.routineRunsIn(conversation.id)[0] ?? null
    if (run) this.deps.schedules.markFinished(run.id, 'awaiting', this.now())
    else if (conversation.routineId && ref) this.wakeWaits(conversation, ref)
  }

  // What a run's agent asks after it booked itself a wake-up (wake_me) is asked with nobody there, and
  // a routine's conversation is told of through its run alone: the run waits again, until the next
  // pass finds the turn over.
  private wakeWaits(conversation: Conversation, ref: string): void {
    const woke = ref.startsWith('schedule:') ? this.deps.schedules.find(ref.slice('schedule:'.length)) : null
    const run = woke && isWake(woke) ? this.runIn(conversation) : null
    if (!run || run.outcome === 'awaiting') return
    if (run.finishedAt == null) this.deps.schedules.markFinished(run.id, 'awaiting', this.now())
    else this.deps.schedules.reopenAwaiting(run.id)
  }

  // A delegated member of a routine's run waits on the user, or no longer does. Its run reads as
  // waiting meanwhile, even one already settled by its turn (members work on after it); once no
  // member waits, the run is settled again from its turn, if that is over. In an agent's home only
  // a run not settled yet waits on a member: there the user's own turns delegate too.
  private memberChanged(callerId: string): void {
    const caller = this.conversation(callerId)
    if (!caller) return
    const run = this.runIn(caller)
    if (!run?.routineId || (run.status !== 'starting' && run.status !== 'started')) return
    if (this.memberWaits(caller.id)) {
      if (run.outcome === 'awaiting') return
      if (run.finishedAt == null) this.deps.schedules.markFinished(run.id, 'awaiting', this.now())
      else if (caller.routineId) this.deps.schedules.reopenAwaiting(run.id)
      return
    }
    if (run.outcome !== 'awaiting' || caller.chat?.turn === 'awaiting') return
    const items = this.deps.conversations.chatPage(caller.id).items
    const ended = items.findLast((item) => item.kind === 'turn' && this.turnOf(caller.id, run, item))
    if (ended?.kind === 'turn') this.finishTurn(run.id, ended, turnReply(items, ended), quietTurn(items, ended))
  }

  // The run a conversation works for now: in a routine's own conversation (its run's, or the one
  // it reuses) its latest run there, in an agent's home the earliest of those not settled yet.
  private runIn(conversation: Conversation): ScheduledRun | null {
    const { routineId } = conversation
    if (!routineId) return this.deps.schedules.routineRunsIn(conversation.id)[0] ?? null
    const own = this.deps.schedules.find(conversation.id)
    if (own?.routineId) return own
    return this.deps.schedules.runsFor(routineId, null, 10).find((run) => run.conversationId === conversation.id) ?? null
  }

  private memberWaits(callerId: string): boolean {
    return this.deps.conversations.listAll().some((member) => member.parentConversationId === callerId && member.agentCallId && member.archivedAt == null && member.chat?.turn === 'awaiting')
      || (this.deps.handedOut?.ownerWaits(callerId) ?? false)
  }

  // A run of a routine changed in the scheduler's hands; the routines are read out again, once,
  // after the scheduler is done. One that failed may be the failure too many.
  runChanged(run: ScheduledRun): void {
    if (run.routineId && routineRunVerdict(run) === 'failed') this.pauseIfFailing(run.routineId)
    // Any other end goes through finishTurn or reconcile.
    if (run.status === 'failed' && !run.seenAt) this.toNoteHome(run.id)
    this.announce()
  }

  // Runs that keep failing would go on failing at every occurrence until the user looks: the routine
  // pauses itself instead (pausesForFailures), saying why, and the clients tell the user.
  private pauseIfFailing(id: string): void {
    const routine = this.rows('WHERE id = ?', id)[0]
    if (!routine) return
    if (pausesForFailures(routine, this.deps.schedules.runsFor(id, null, FAILURE_HISTORY), this.resumedAt(id))) this.pause(id, ROUTINE_PAUSED_BY_FAILURES)
  }

  // When the user last resumed it: what came before that they have seen to.
  private resumedAt(id: string): number | null {
    const resumed = this.db.prepare('SELECT resumed_at AS resumedAt FROM routines WHERE id = ?').get(id)?.resumedAt
    return resumed === null || resumed === undefined ? null : Number(resumed)
  }

  private pause(id: string, reason: string): void {
    this.write(id, { enabled: 0, next_run_at: null, paused_reason: reason })
    this.deps.schedules.cancelRoutineRuns(id, 'routine-paused')
  }

  // Recover turns saved to the log before the run was settled. Mark them lost only if their
  // agent is gone and no resume is coming.
  private reconcile(): void {
    for (const run of this.deps.schedules.unfinishedRoutineRuns()) {
      // Its own conversation, under its id, the routine's reused one, or the home it was sent into.
      const conversationId = run.conversationId ?? run.id
      const conversation = this.conversation(conversationId)
      if (!conversation) {
        this.deps.schedules.markFinished(run.id, 'interrupted', this.now(), 'conversation-not-found')
        this.toNoteHome(run.id)
        continue
      }
      if ((conversation.chat && conversation.chat.turn !== 'idle') || this.memberWaits(conversationId)) continue
      if (this.deps.schedules.openFor(conversation.id).some(({ target }) =>
        target.kind === 'resume' || (target.kind === 'conversation' && target.resumes))) continue
      const items = this.deps.conversations.chatPage(conversation.id).items
      const ended = items.findLast((item) => item.kind === 'turn' && this.turnOf(conversation.id, run, item))
      if (ended?.kind === 'turn') this.finishTurn(run.id, ended, turnReply(items, ended), quietTurn(items, ended))
      else if (!conversation.sessionId) {
        this.deps.schedules.markFinished(run.id, 'interrupted', this.now(), 'agent-lost')
        this.toNoteHome(run.id)
      }
    }
  }

  // The routines that run this agent are paused: it was archived, and each would only fail at its
  // next occurrence. How many there were.
  pauseFor(profileId: string): number {
    const running = this.rows('WHERE enabled = 1').filter((routine) => routine.target.kind === 'profile' && routine.target.profileId === profileId)
    for (const routine of running) {
      this.write(routine.id, { enabled: 0, next_run_at: null, paused_reason: 'profile-archived' })
      this.deps.schedules.cancelRoutineRuns(routine.id, 'routine-paused')
    }
    if (running.length > 0) this.announce()
    return running.length
  }

  // A run that had nothing to say booked a wake-up, and the turn that began has: the user, told
  // nothing of the run, is told of it now. One that failed is told of too.
  private wakeEnded(conversationId: string, turn: Extract<ChatItem, { kind: 'turn' }>): void {
    if (turn.state === 'interrupted') return
    const target = this.deps.schedules.wakeForTurn(conversationId, turn.id)?.target
    const run = target?.kind === 'conversation' && target.routineRunId ? this.deps.schedules.find(target.routineRunId) : null
    const quiet = this.deps.conversations.turnQuiet(conversationId, turn)
    if (!run?.quiet || (quiet && !this.leavesAsked(run))) return
    this.deps.schedules.speakUp(run.id, turn.state, turn.at, turn.state === 'failed' ? turn.error : null,
      quiet ? null : this.deps.conversations.turnReply(conversationId, turn).slice(0, RESULT_CHARS) || null)
  }

  // Whether it left the user something to answer, which they are told of whatever its agent said.
  private leavesAsked(run: ScheduledRun): boolean {
    return (this.deps.asks?.(run.id) ?? false) || Boolean(run.conversationId && this.conversation(run.conversationId)?.chat?.request)
  }

  // quiet: the turn only said there is nothing to say. What a wake-up said since stands for it.
  private finishTurn(id: string, turn: Extract<ChatItem, { kind: 'turn' }>, reply: string, quiet: boolean): void {
    const settling = quiet ? this.deps.schedules.find(id) : null
    const since = settling && this.saidSince(settling).last
    const silent = settling && !since ? this.leavesAsked(settling) ? 'asks' : 'quiet' : null
    const changed = this.deps.schedules.markFinished(id, turn.state, turn.at, turn.state === 'completed' ? null : turn.error,
      silent ? null : (since?.reply ?? reply).slice(0, RESULT_CHARS) || null, silent)
    if (changed) this.toNoteHome(id)
    if (!changed || turn.state !== 'completed') return
    // Register at the moment the run settles well, and only if the routine names a handoff now.
    // A handoff turned on later must not pick this run up from history (feature routine-handoff).
    const run = this.deps.schedules.find(id)
    if (!run?.routineId || !this.get(run.routineId)?.handoff) return
    // Only a fresh registration hands on now. A run settled again after a member waited on it is
    // already registered (1) or done (2); retryHandoffs handles the former, the link guards both.
    if (this.deps.schedules.registerHandoff(id)) this.handoff(id)
  }

  // A run that just ended is noted in its agent's home, if its routine says so now. As with a
  // handoff, one turned on later picks up no earlier run.
  private toNoteHome(id: string): void {
    const run = this.deps.schedules.find(id)
    const target = run?.routineId ? this.get(run.routineId)?.target : null
    if (!run || target?.kind !== 'profile' || !target.noteHome) return
    if (this.deps.schedules.registerHomeNote(id)) this.noteHome(run)
  }

  // Once what it left open is over. Nothing is noted of one that had nothing to say, nor for an
  // agent with no home conversation then.
  private noteHome(run: ScheduledRun): void {
    if (run.outcome === 'awaiting') return
    const concluded = this.conclusion(run)
    if (!concluded) return
    const target = run.routineId ? this.get(run.routineId)?.target : null
    const failed = run.status === 'failed'
    const completed = !failed && run.outcome === 'completed'
    if (target?.kind === 'profile' && target.noteHome && !(completed && concluded.result === null)) {
      const profileId = (run.conversationId ? this.conversation(run.conversationId)?.profile?.id : null) ?? target.profileId
      try {
        this.deps.noteHome?.(profileId, {
          runId: run.id, title: run.title, at: run.finishedAt ?? run.settledAt ?? this.now(),
          outcome: failed ? 'not-started' : run.outcome ?? 'completed', result: runExcerpt(concluded.result ?? ''),
          error: completed ? null : run.error, conversationId: run.conversationId
        })
      } catch (error) {
        // Tried again at the next pass, as a handoff is.
        this.warnHandoff(run.id, `[antumi-core] run ${run.id} could not be noted in its agent's home:`, error)
        return
      }
    }
    this.deps.schedules.settleHomeNote(run.id)
  }

  // A completed run's result becomes a task for the named agent or team: the run's reply is the
  // task's details, in the projects the run actually used, with the handoff's instruction above
  // them. Once per run: the mark to 2 shares the task's transaction, so a run settled again after a
  // member waited on makes no second task. A team's task is left pending: teams do not run unattended
  // (squad-schedule-unsupported), so the user starts it.
  private handoff(runId: string): void {
    const tasks = this.deps.tasks
    const mode = this.deps.unattendedMode?.()
    if (!tasks || !mode) return
    const run = this.deps.schedules.find(runId)
    if (!run?.routineId) return
    const routine = this.get(run.routineId)
    const handoff = routine?.handoff
    // The handoff was turned off (or the routine went) before this run's task was made: the run is
    // let go, so turning a handoff on again later does not hand on an old result.
    if (!handoff) {
      this.deps.schedules.unregisterHandoff(run.id)
      return
    }
    const concluded = this.conclusion(run)
    if (!concluded) return
    const { result } = concluded
    // Nothing came of it, so there is nothing to hand on.
    if (result === null) {
      this.deps.schedules.unregisterHandoff(run.id)
      return
    }
    const repos = this.handoffRepos(run, routine)
    if (repos.length === 0) {
      this.warnHandoff(run.id, `[antumi-core] routine ${routine.id} cannot hand its run on: no projects to work in`)
      return
    }
    try {
      // TaskTitle caps a task title at 200 chars and a routine title can be that long on its own, so
      // cut the name to keep the suffix — the handoff task title stays within the protocol's limit.
      const suffix = ' · 移交处理'
      const name = routine.title.length > 200 - suffix.length ? routine.title.slice(0, 200 - suffix.length) : routine.title
      const task = tasks.create({
        title: `${name}${suffix}`,
        details: [handedOnResult(handoff.instruction, result), `—— 来自定时任务「${routine.title}」的运行结果`].filter(Boolean).join('\n\n'),
        repos,
        ...(handoff.kind === 'agent' ? { agent: handoff.agent } : handoff.kind === 'profile' ? { profileId: handoff.profileId } : { squadId: handoff.squadId })
      }, this.deps.schedules.handoffLink(run.id))
      if (run.conversationId) tasks.handedOn?.(run.conversationId, task.id)
      if (handoff.kind !== 'squad' && handoff.autoStart !== false) {
        void tasks.start(task.id, mode).catch((error) => {
          console.warn(`[antumi-core] handoff task ${task.id} of routine ${routine.id} did not start:`, error)
        })
      }
    } catch (error) {
      // No task was committed: the run stays registered (1) for a later pass to try again, once
      // whatever broke the create is fixed. The mark to 2 lives in the create's transaction, so a
      // failure here rolls it back with the task rather than losing the run's result for good.
      this.warnHandoff(run.id, `[antumi-core] routine ${routine.id} could not hand its run on:`, error)
    }
  }

  // What a run came to once it is done: its result, or what the last turn that followed from it came
  // to, begun by the user's word on a question it left them (ask_user) or by a wake-up its agent
  // booked (wake_me); a null result where none of them had anything to say. Null while a question is
  // open, a wake-up is to come or such a turn is not over. Read each time from the database and the
  // chat's log, so a restart of core loses nothing.
  private conclusion(run: ScheduledRun): { result: string | null } | null {
    if (leftOpen({ asks: this.deps.asks?.(run.id, false) ?? false, wakes: this.deps.schedules.wakesFor(run.id).some(isScheduleOpen) })
      || this.deps.followUps?.(run.id).some(({ delivered }) => !delivered)) return null
    const { open, last } = this.saidSince(run)
    return open ? null : { result: last?.reply ?? (this.deps.schedules.saidNothing(run.id) ? null : run.result ?? '') }
  }

  // open: one of those turns is not over.
  private saidSince(run: ScheduledRun): { open: boolean; last: { at: number; reply: string } | null } {
    const conversation = run.conversationId ? this.conversation(run.conversationId) : null
    const refs = [...(this.deps.followUps?.(run.id) ?? []).map(({ ref }) => ref), ...this.deps.schedules.wakesFor(run.id).flatMap((wake) => wake.status === 'started' ? [`schedule:${wake.id}`] : [])]
    if (!conversation || refs.length === 0) return { open: false, last: null }
    const { items } = this.deps.conversations.chatPage(conversation.id)
    let open = false
    let last: { at: number; reply: string } | null = null
    for (const ref of refs) {
      const turn = this.turnBegunBy(conversation, items, ref)
      if (turn === 'open') { open = true; continue }
      const reply = turn?.state === 'completed' && !quietTurn(items, turn) ? turnReply(items, turn).slice(0, RESULT_CHARS) : ''
      if (turn && reply && (!last || turn.at >= last.at)) last = { at: turn.at, reply }
    }
    return { open, last }
  }

  // The turn a message began, once over; 'open' while it is not, and null where it was lost.
  private turnBegunBy(conversation: Conversation, items: readonly ChatItem[], message: string): Extract<ChatItem, { kind: 'turn' }> | 'open' | null {
    // A turn the usage limit stopped is carried on by a run of its own.
    for (let ref = message; ;) {
      const limit = items.findLast((item) => item.kind === 'usageLimit' && item.id === `limit:${ref}`)
      const resumed = limit ? this.deps.schedules.runForLimit({ stageId: limit.stageId, itemId: limit.id }) : null
      if (resumed && isScheduleOpen(resumed)) return 'open'
      if (resumed?.status === 'started') { ref = `schedule:${resumed.id}`; continue }
      // One put into a turn already running ends with that.
      const at = items.findIndex((item) => item.kind === 'user' && item.steer && item.id === `u:${ref}`)
      const turn = items.find((item, index) => item.kind === 'turn' && (item.id === `turn:${ref}` || (at >= 0 && index > at && item.stageId === items[at]!.stageId)))
      if (turn?.kind === 'turn') return turn
      if (conversation.starting || (conversation.sessionId && conversation.chat?.turn !== 'idle')) return 'open'
      const state = this.deps.conversations.sourceDeliveryReceipt(conversation.id, ref, 'queued')?.state
      return state === 'queued' || state === 'held' ? 'open' : null
    }
  }

  // A handoff that cannot go through is tried every pass; say so once per run, not every minute.
  private warnHandoff(runId: string, ...message: unknown[]): void {
    if (this.handoffWarned.has(runId)) return
    this.handoffWarned.add(runId)
    console.warn(...message)
  }

  // The projects a handoff task works in: the ones the run itself used (its conversation), so a
  // result from project A is never sent to a project B the routine was edited to since. A run with
  // no projects of its own falls back to what the routine names now, then to its saved agent's home.
  private handoffRepos(run: ScheduledRun, routine: Routine): string[] {
    const used = run.conversationId ? this.conversation(run.conversationId)?.projectPaths ?? [] : []
    if (used.length) return [...used]
    const { target } = routine
    if (target.kind === 'new') return target.projectPaths
    return target.projectPaths.length ? target.projectPaths : this.profile(target.profileId)?.projectPaths ?? []
  }

  // Handoffs that did not go through are tried again every pass: a run registered at settle time
  // whose task could not be made — the target was archived, or core stopped in between — is handed
  // on once the way is clear, instead of its result being lost for good. So is one that waited for
  // what the run left open (conclusion), and so are the runs still to be noted in a home.
  private retryHandoffs(conversationId?: string): void {
    for (const run of this.deps.schedules.pendingHomeNotes()) if (!conversationId || run.conversationId === conversationId) this.noteHome(run)
    for (const run of this.deps.schedules.pendingHandoffs()) if (!conversationId || run.conversationId === conversationId) this.handoff(run.id)
  }

  private previousRunning(routine: Routine): boolean {
    if (this.deps.schedules.hasBlockingRun(routine.id)) return true
    const conversation = routine.conversationId ? this.conversation(routine.conversationId) : null
    return Boolean(conversation && (conversation.starting || (conversation.chat?.request && !isUserQuestion(conversation.chat.request.requestId)) || (conversation.sessionId && !this.deps.conversations.agentIdle(conversation.id))))
  }

  private agentFor(routine: Routine): AgentKind {
    const conversation = routine.conversationId ? this.conversation(routine.conversationId) : null
    return conversation?.agent ?? this.pickAgent(routine)
  }

  private profile(id: string): AgentProfile | null {
    return this.deps.profiles?.saved(id) ?? null
  }

  // Whether a run of the routine waits for the user where its agent asks (routineProfileRun).
  private waits(routine: Pick<Routine, 'target'>): boolean {
    if (routine.target.kind !== 'profile') return false
    const profile = this.profile(routine.target.profileId)
    return profile !== null && routineProfileRun(profile, routine.target).kind === 'waits'
  }

  private checkProfile(routine: Pick<Routine, 'target'>): void {
    if (routine.target.kind !== 'profile') return
    const blocker = checkRoutineProfile(this.profile(routine.target.profileId), routine.target, this.deps.profiles?.home)
    if (blocker) throw new Rejection(blocker, PROFILE_BLOCKED[blocker])
  }

  private check(fields: RoutineFields, before?: RoutineTarget): Pick<RoutineFields, 'title' | 'schedule' | 'target'> {
    const title = fields.title.trim()
    if (!title) throw new Rejection('invalid-params', 'a routine needs a title')
    if (!isValidSchedule(fields.schedule)) throw new Rejection('routine-invalid-schedule', 'the schedule names no time')
    const { target } = fields
    if (!target.text && !target.images?.length) throw new Rejection('routine-no-prompt', 'a routine needs an instruction or images')
    if (target.kind === 'profile') {
      this.checkProfile({ target })
      const { noteHome = before?.kind === 'profile' && before.noteHome, ...rest } = target
      // One sent into the home is there already.
      return { title, schedule: fields.schedule, target: { ...rest, ...(noteHome && target.into === 'new' ? { noteHome: true } : {}) } }
    }
    if (target.agent !== 'auto') checkUnattended(target.agent)
    // The agent picked at start chooses its own model.
    const cleaned = target.agent === 'auto' ? { ...target, model: undefined, effort: undefined, modelProvider: undefined } : target
    return { title, schedule: fields.schedule, target: cleaned }
  }

  private checkPrecheck(precheck: RoutinePrecheck | null | undefined, target: RoutineTarget): RoutinePrecheck | null {
    if (!precheck) return null
    if (precheckFolder(target) === null) throw new Rejection('routine-precheck-no-project', '预检命令在定时任务的第一个项目里运行，先选一个项目，或者去掉预检')
    return precheck
  }

  // A handoff names an agent, a saved agent or a team, as it is now: it must still be able to take
  // the work on, and one started at once must be an agent unattended runs are allowed on. Without
  // the deps to ask, a team or saved agent is taken at its word and found out at the run.
  private checkHandoff(handoff: RoutineHandoff | null | undefined): RoutineHandoff | null | undefined {
    if (handoff === undefined || handoff === null) return handoff ?? null
    if (handoff.kind === 'agent') {
      if (handoff.autoStart !== false) checkUnattended(handoff.agent)
      return handoff
    }
    if (handoff.kind === 'profile') {
      const profile = this.profile(handoff.profileId)
      if (!profile || profile.archivedAt !== null) throw new Rejection('profile-not-found', '要移交的智能体已经不存在')
      if (!takesWork(profile)) throw new Rejection('profile-coordinator', '只协调的智能体不能接收移交')
      if (handoff.autoStart !== false) checkUnattended(profile.agent)
      return handoff
    }
    if (this.deps.squads) {
      const squad = this.deps.squads.get(handoff.squadId)
      if (!squad || squad.archivedAt !== null) throw new Rejection('squad-not-found', '要移交的团队已经不存在')
    }
    return handoff
  }

  private describe(row: Row): Routine {
    const lastRun = this.deps.schedules.lastRunFor(row.id)
    return { ...row, unread: this.deps.schedules.unreadCount(row.id), lastRun: lastRun && this.shown(lastRun) }
  }

  // A run that ended well with a question left for the user reads as waiting on them. Only shown so:
  // kept as completed, it does not hold up the routine's next run.
  private shown(run: ScheduledRun): ScheduledRun {
    return run.status === 'started' && run.outcome === 'completed' && this.deps.asks?.(run.id) ? { ...run, outcome: 'awaiting', quiet: undefined } : run
  }

  // The run a question asked, or a wake-up booked, in this turn belongs to: the turn's own, or that
  // of the question or wake-up the turn follows from, else the one the routine's
  // conversation was last opened or reused for (a turn that took in what the run handed out).
  runAsking(conversationId: string, ref: string | null): string | null {
    const run = ref ? this.deps.schedules.routineRunForTurn(conversationId, `turn:${ref}`) : null
    if (run) return run.id
    const woke = ref ? this.deps.schedules.wakeForTurn(conversationId, `turn:${ref}`)?.target : null
    const followed = (woke?.kind === 'conversation' ? woke.routineRunId : null) ?? (ref ? this.deps.answered?.(ref) : null)
    if (followed) return followed
    const conversation = this.conversation(conversationId)
    return conversation?.routineId ? this.runIn(conversation)?.id ?? null : null
  }

  // The run an agent writes to-dos in, by the turn it is at: its own, or one that follows from it.
  // Null in a turn the user's message began, though it is in the run's conversation: core's own
  // messages carry a prefixed ref (schedule:, agent-result:, …), the user's a bare one.
  todoRun(conversationId: string): { id: string | null; routineId: string; patrol: boolean } | null {
    const ref = this.deps.conversations.activeTurnRef(conversationId)
    if (ref !== null && !ref.includes(':')) return null
    const runId = this.runAsking(conversationId, ref)
    const routineId = (runId ? this.deps.schedules.find(runId)?.routineId : null) ?? this.conversation(conversationId)?.routineId
    return routineId ? { id: runId, routineId, patrol: this.rows('WHERE id = ?', routineId)[0]?.patrol === true } : null
  }

  // One closed without an answer leaves the run's result to hand on as it is.
  questionChanged(): void {
    this.retryHandoffs()
    this.announce()
  }

  private found(id: string): Routine {
    const routine = this.get(id)
    if (!routine) throw new Rejection('routine-not-found', `no routine ${id}`)
    return routine
  }

  private conversation(id: string): Conversation | null {
    try {
      return this.deps.conversations.get(id)
    } catch {
      return null
    }
  }

  private write(id: string, values: Record<string, SQLInputValue>): void {
    // Paused or given another time: the occurrence its precheck runs for is no more.
    if ('next_run_at' in values) this.prechecks.get(id)?.abort()
    const keys = Object.keys(values)
    this.db.prepare(`UPDATE routines SET ${keys.map((key) => `${key} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((key) => values[key] ?? null), this.now(), id)
  }

  // Once per turn of the event loop: a pass touches many runs, the clients hear of it once.
  private announce(): void {
    if (this.pending) return
    this.pending = setTimeout(() => {
      this.pending = null
      this.deps.emit(this.list())
    }, 0)
    this.pending.unref()
  }

  private rows(where: string, ...values: SQLInputValue[]): Row[] {
    return this.db.prepare(`${SELECT} ${where}`).all(...values).flatMap((raw) => {
      const schedule = RoutineSchedule.safeParse(JSON.parse(String(raw.schedule)))
      const target = RoutineTarget.safeParse(JSON.parse(String(raw.target)))
      if (!schedule.success || !target.success) {
        console.error(`[antumi-core] routine ${String(raw.id)} cannot be read; skipping it`)
        return []
      }
      // A handoff this core cannot read is left out rather than taking the routine with it.
      let handoff: RoutineHandoff | null = null
      if (raw.handoff !== null && raw.handoff !== undefined) {
        const unread = () => console.error(`[antumi-core] routine ${String(raw.id)} has a handoff that cannot be read; running it without one`)
        try {
          const parsed = RoutineHandoff.safeParse(JSON.parse(String(raw.handoff)))
          if (parsed.success) handoff = parsed.data
          else unread()
        } catch { unread() }
      }
      const precheck = typeof raw.precheck === 'string' ? RoutinePrecheck.safeParse(JSON.parse(raw.precheck)) : null
      if (precheck && !precheck.success) console.error(`[antumi-core] routine ${String(raw.id)} has a precheck that cannot be read; running it without one`)
      return [{
        id: String(raw.id), title: String(raw.title), enabled: Boolean(raw.enabled), schedule: schedule.data, target: target.data,
        ...(handoff ? { handoff } : {}),
        ...(precheck?.success ? { precheck: precheck.data } : {}),
        conversationMode: RoutineConversationMode.parse(raw.conversationMode),
        conversationId: raw.conversationId === null ? null : String(raw.conversationId),
        nextRunAt: raw.nextRunAt === null ? null : Number(raw.nextRunAt), lastFiredAt: raw.lastFiredAt === null ? null : Number(raw.lastFiredAt),
        pausedReason: raw.pausedReason === null || raw.pausedReason === undefined ? null : String(raw.pausedReason),
        ...(raw.patrol ? { patrol: true } : {}),
        createdAt: Number(raw.createdAt), updatedAt: Number(raw.updatedAt)
      }]
    })
  }
}
