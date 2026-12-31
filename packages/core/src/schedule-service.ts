import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import {
  conversationRunRule,
  hasReadOnlyFence,
  isWake,
  KEPT_PRECHECK_SKIPS,
  ASK_USER_TOOL,
  MAX_WAKE_RELAYS,
  MAX_WAKES,
  nextWake,
  wakeTime,
  type Wake,
  type WakeInput,
  agentDescriptor,
  checkRoutineProfile,
  isPlanApproval,
  isTaskOver,
  limitOf,
  capCounts,
  quotaVerdict,
  routineProfileRun,
  routineReads,
  routineRunTitle,
  usageLevel,
  ScheduledRun,
  ScheduledTarget,
  type AgentKind,
  type AgentProfile,
  type AgentUsage,
  type ChatItem,
  type ChatPermissionMode,
  type ChatReference,
  type Conversation,
  type LimitRef,
  type RequestedTarget,
  type Routine,
  type RoutineOutcome,
  type RoutinePrecheckResult,
  type RoutineProfileTarget,
  type ScheduleTaskBlocker,
  type Task,
  type UnattendedMode
} from '@antumi/protocol'
import { CONTINUE_TEXT } from './agent-prompt'
import { QUESTION_REPLY_PREFIX } from './chat-driver'
import { checkUnattended } from './agents'
import type { ConversationService } from './conversation-service'
import { withAsked, type InstructionMemory } from './message-additions'
import { Rejection } from './rejection'
import type { TaskCreationLink } from './task-store'

const TICK_MS = 60_000
// The quota's clock and the provider's may disagree by a moment.
export const GRACE_MS = 5_000
// Nobody could say when the quota resets: look again after this long.
const UNKNOWN_RESET_MS = 15 * 60_000
// How long to wait after a start that did not go through, by how many have failed so far.
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000]
const MAX_ATTEMPTS = 4
// A run started this long ago no longer holds its agent's turn for the next one.
const HOLD_MS = 24 * 60 * 60_000
// How long after a used-up quota comes back runs still go one at a time, spare quota or not:
// every run that waited for it is due at once.
const REFILL_MS = 30 * 60_000
// How long settled runs stay in the list, and at most how many; a resume, which nobody asked for,
// is cleared sooner.
const KEEP_SETTLED_MS = 7 * 24 * 60 * 60_000
const KEEP_SETTLED_RESUME_MS = 24 * 60 * 60_000
const KEEP_SETTLED = 50
// A resume that went out this recently and hit the limit again: the quota reading that let it go
// was wrong, so the next waits a while rather than trying every minute.
const RELIMIT_MS = 2 * 60_000
// Refusals that another try may get past: the agent is busy, a route is still shutting down, or the
// daemon is not back yet.
const TRANSIENT = new Set(['chat-busy', 'branch-switch-busy', 'conversation-running', 'daemon-unavailable', 'provider-route-busy'])

const SELECT = `SELECT id, target, title, agent, not_before AS notBefore, check_at AS checkAt, resets_at AS resetsAt,
  held_by AS heldBy, position, status, conversation_id AS conversationId, attempts, error, created_at AS createdAt, settled_at AS settledAt,
  routine_id AS routineId, due_at AS dueAt, finished_at AS finishedAt, outcome, seen_at AS seenAt, result, quiet, precheck, limit_retired
  FROM scheduled_runs`
const OPEN = "status IN ('waiting', 'starting')"
// A routine run the user has yet to look at: its turn ended, or it never got to start.
const UNREAD = "seen_at IS NULL AND (finished_at IS NOT NULL OR status = 'failed')"

// What a run that had nothing to say is kept as (ScheduledRun.quiet): told of all the same where it
// left the user a question.
const QUIET = 1
const QUIET_BUT_ASKS = 2

type Row = LimitRun & { position: number }
// A run as the usage-limit card reads it: with when core looks at it next.
export type LimitRun = ScheduledRun & { checkAt: number | null; limitRetired: boolean }

function row(raw: Record<string, unknown>): Row {
  const target = ScheduledTarget.safeParse(JSON.parse(String(raw.target)))
  const run = ScheduledRun.parse({
    ...raw,
    quiet: raw.quiet === QUIET ? true : undefined,
    target: target.success ? target.data : { kind: 'task', taskId: '' },
    status: target.success ? raw.status : 'cancelled',
    precheck: typeof raw.precheck === 'string' ? JSON.parse(raw.precheck) : undefined
  })
  return { ...run, checkAt: raw.checkAt === null ? null : Number(raw.checkAt), position: Number(raw.position), limitRetired: raw.limit_retired === 1 }
}

function publicRun({ checkAt: _checkAt, position: _position, limitRetired: _limitRetired, ...run }: Row): ScheduledRun {
  return run
}

// The conversation a run goes on in: named by its target, or, for a routine's run, the one it
// opened, once it has.
function conversationOf(run: Pick<ScheduledRun, 'target' | 'conversationId'>): string | null {
  const { target } = run
  if (target.kind === 'task') return null
  if (target.kind === 'routine') return run.conversationId
  return target.conversationId
}

// The account a conversation was given (conversations.setAccount), rather than its agent's active one.
export type PinnedAccount = { agent: AgentKind; account: string }

export type ScheduleDeps = {
  tasks: {
    get(id: string): Task | null
    scheduleBlocker(id: string): ScheduleTaskBlocker | null
    start(id: string, allowBypass: boolean | undefined, unattended: UnattendedMode): Promise<Task>
    resumeChat(id: string, allowBypass?: boolean): Promise<Task>
    autoRuns?(): Task[]
    disableAutoRun?(id: string): void
  }
  conversations: Pick<ConversationService, 'get' | 'create' | 'continue' | 'send' | 'runScheduled' | 'sentRef' | 'capacityAvailable' | 'unattendedStartMode'> & Partial<Pick<ConversationService, 'waitingPlanRequest' | 'leaveSpentAccount' | 'chatItem' | 'permissionModeOf'>>
  // pinned: the account a run's conversation was given, whose reading then stands for its agent's.
  usage: { list(pinned?: PinnedAccount): AgentUsage[]; refresh(agents: ReadonlySet<AgentKind>): Promise<AgentUsage[]> }
  beforeQuotaWait?(agent: AgentKind): Promise<void>
  // The mode runs start in, as the user last set it.
  mode: () => UnattendedMode
  emit: (runs: ScheduledRun[]) => void
  // A run that answers a usage limit changed: the card for that limit says so (UsageLimitResumes).
  limitChanged: (conversationId: string, limit: LimitRef) => void
  // The routines (RoutineService): what comes due is made into runs at the start of every pass,
  // a run reads its routine when it starts, an 'auto' routine is given an agent, and the
  // routines hear of every change to one of their runs.
  routines: {
    pass(): Promise<void>
    get(id: string): Routine | null
    pickAgent(routine: Routine): AgentKind
    runChanged(run: ScheduledRun): void
    // The routine's run a turn is for, which a wake-up booked in it is for too.
    runAsking?(conversationId: string, ref: string | null): string | null
  }
  // The saved agents a routine may run (AgentProfileService): as each is now, and the mode the
  // user holds it to as its agent has it. Without them, such a routine's run fails.
  // openHome: the agent's home conversation, opened if it has none, for a run sent into it.
  profiles?: { saved(id: string): AgentProfile | null; heldMode(profile: AgentProfile): Promise<ChatPermissionMode | null>; openHome?(id: string): Promise<Conversation> }
}

// Starts what is to start later once its time has come and its agent has quota again: a task the
// user scheduled, carried out unattended; a conversation, going on with its plan or a message; or
// a conversation whose turn the usage limit stopped, which core schedules by itself to resume as
// it was. Runs of one agent go one at a time in list order, so a quota that has just reset is not
// spent all at once; with quota to spare they start side by side, one a pass. The plan lives in the database and is checked every minute: it outlasts the
// window closing and core restarting, and a computer that slept goes on once it wakes.
export class ScheduleService {
  private readonly db: DatabaseSync
  private timer: ReturnType<typeof setInterval> | undefined
  private stopped = false
  private ticking: Promise<void> | null = null
  private queued: Promise<void> | null = null
  // When each agent's used-up quota came back, or is to, by the model it caps (null: every model);
  // kept in memory only.
  private readonly refilledAt = new Map<string, Map<string | null, number>>()

  constructor(
    file: string,
    private readonly deps: ScheduleDeps,
    private readonly now: () => number = Date.now
  ) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL')
  }

  start(): void {
    // A start core was making when it stopped: it went through, or it is tried again.
    for (const run of this.rows("WHERE status = 'starting'")) {
      const conversationId = this.startedIn(run)
      if (conversationId !== undefined) this.settle(run, { status: 'started', conversation_id: conversationId, settled_at: this.now() })
      else if (run.target.kind === 'resume' && run.limitRetired) this.settle(run, { status: 'cancelled', settled_at: this.now() })
      else this.settle(run, { status: 'waiting', check_at: null })
    }
    this.timer = setInterval(() => this.kick(), TICK_MS)
    this.timer.unref()
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearInterval(this.timer)
    try { await this.ticking }
    finally { this.db.close() }
  }

  // The open runs in the order they go, then the latest settled. A routine's runs, once settled,
  // are its history (RoutineService), not the list's: an hourly routine would fill it alone.
  list(): ScheduledRun[] {
    const now = this.now()
    const open = this.rows(`WHERE ${OPEN} ORDER BY position`)
    const settled = this.rows(`WHERE NOT ${OPEN} AND routine_id IS NULL AND settled_at > ? ORDER BY settled_at DESC LIMIT ?`, now - KEEP_SETTLED_MS, KEEP_SETTLED * 4)
      .filter((run) => run.target.kind !== 'resume' || (run.settledAt ?? 0) > now - KEEP_SETTLED_RESUME_MS)
      .slice(0, KEEP_SETTLED)
    return [...open, ...settled].map(publicRun)
  }

  // Runs still to start, which keep the computer awake. Not an agent's wake-up, which may be weeks
  // off: one the computer slept through goes once it wakes.
  openCount(): number {
    const found = this.db.prepare(`SELECT COUNT(*) AS count FROM scheduled_runs WHERE ${OPEN} AND json_extract(target, '$.wake') IS NOT 1`).get()
    return Number(found?.count ?? 0)
  }

  // A conversation run made where a resume waits takes the resume's place: the one run then both
  // continues the stopped turn and carries the user's message, under one id, so nothing goes twice.
  create(requested: RequestedTarget, notBefore: number | null): ScheduledRun {
    if (requested.kind === 'conversation' && hasReadOnlyFence(this.deps.conversations.get(requested.conversationId))) {
      throw new Rejection('chat-option-invalid', '只读会话不能无人值守执行')
    }
    const target = this.withPlan(requested)
    const { title, agent } = this.describe(target)
    checkUnattended(agent)
    if (target.kind === 'task') {
      const blocker = this.deps.tasks.scheduleBlocker(target.taskId)
      if (blocker) throw new Rejection(blocker)
      if (this.rows(`WHERE ${OPEN}`).some((run) => run.target.kind === 'task' && run.target.taskId === target.taskId)) {
        throw new Rejection('already-scheduled', 'this task is already scheduled')
      }
    }
    const resume = target.kind === 'conversation' ? this.openFor(target.conversationId).find((run) => run.target.kind === 'resume') : undefined
    if (resume && resume.status === 'waiting') {
      this.settle(resume, {
        target: JSON.stringify({ ...target, resumes: limitOf(resume.target) }),
        not_before: notBefore, check_at: null, resets_at: null, attempts: 0, error: null
      })
      this.limitChanged(resume)
      this.kick()
      return publicRun(this.found(resume.id))
    }
    const id = this.insert(target, title, agent, notBefore, this.lastPosition() + 1)
    this.kick()
    return publicRun(this.found(id))
  }

  // A wake-up an agent books for its own conversation. A run like the user's, but never in a usage
  // limit's place: that would hold the stopped turn back until the wake-up's time.
  // ref: the message whose turn it is booked in.
  wake(conversationId: string, input: WakeInput, ref: string | null = null): Wake {
    const time = wakeTime(input, this.now())
    if ('problem' in time) throw new Rejection('wake-time', time.problem)
    if (this.wakes(conversationId).length >= MAX_WAKES) throw new Rejection('wake-limit', `这条会话已经约了 ${MAX_WAKES} 个还没到点的叫醒，先取消一个再约`)
    const nth = nextWake(this.wakeBehind(conversationId, ref))
    if (nth === null) throw new Rejection('wake-relay', `你已经连续 ${MAX_WAKE_RELAYS} 次在叫醒里再约叫醒，中间用户没有回来过，不能再约了。用 ${ASK_USER_TOOL} 把情况留给用户，或者说明做到哪了，直接结束这一轮`)
    const routineRunId = this.deps.routines.runAsking?.(conversationId, ref) ?? undefined
    const target: ScheduledTarget = { kind: 'conversation', conversationId, text: input.note, wake: true, nth, ...(routineRunId ? { routineRunId } : {}) }
    const { title, agent } = this.describe(target)
    checkUnattended(agent)
    const id = this.insert(target, title, agent, time.at, this.lastPosition() + 1)
    return { id, at: time.at, note: input.note }
  }

  // Those still to come, the earliest first.
  wakes(conversationId: string): Wake[] {
    return this.openFor(conversationId).flatMap((run) => run.status === 'waiting' && run.target.kind === 'conversation' && run.target.wake
      ? [{ id: run.id, at: run.notBefore ?? run.createdAt, note: run.target.text }] : []).sort((a, b) => a.at - b.at)
  }

  // The wake-up whose turn this is, for the count of those in a row: the turn's own, a limit's resume
  // included, or, in a turn that something else than a schedule began (a delegation's result), that
  // of the last run to start there. A routine's or the user's schedule begins a count anew.
  private wakeBehind(conversationId: string, ref: string | null): { nth?: number } | null {
    if (ref?.startsWith(QUESTION_REPLY_PREFIX)) return null
    const turn = ref ? this.startedBy(conversationId, `turn:${ref}`) : null
    const run = turn && turn.target.kind !== 'resume' ? turn
      : this.rows("WHERE conversation_id = ? AND status = 'started' AND json_extract(target, '$.kind') <> 'resume' ORDER BY settled_at DESC, rowid DESC LIMIT 1", conversationId)[0]
    return run?.target.kind === 'conversation' && run.target.wake ? run.target : null
  }

  // The user did something in the conversation: its wake-ups count from nothing again.
  userSeen(conversationId: string): void {
    this.db.prepare(`UPDATE scheduled_runs SET target = json_set(target, '$.nth', 0)
      WHERE json_extract(target, '$.conversationId') = ? AND json_extract(target, '$.nth') > 0`).run(conversationId)
  }

  // Whether one is still to come, or just being started.
  waking(conversationId: string): boolean {
    return this.openFor(conversationId).some(isWake)
  }

  // When the last to settle came to nothing, cancelled or failed; null where it started.
  wakeCalledOffAt(conversationId: string): number | null {
    const last = this.rows(`WHERE NOT ${OPEN} AND json_extract(target, '$.conversationId') = ? AND json_extract(target, '$.wake') = 1 ORDER BY settled_at DESC, rowid DESC LIMIT 1`, conversationId)[0]
    return last && last.status !== 'started' ? last.settledAt : null
  }

  // Those booked for a routine's run, in its turn or in one that followed from it.
  wakesFor(runId: string): ScheduledRun[] {
    return this.rows("WHERE json_extract(target, '$.routineRunId') = ?", runId).map(publicRun)
  }

  // The wake-up that began the turn, or that a limit's resume carries on.
  wakeForTurn(conversationId: string, turnId: string): ScheduledRun | null {
    const run = this.startedBy(conversationId, turnId)
    return run && isWake(run) ? run : null
  }

  // Whether Antumi began the turn by itself, with nobody waiting for its answer: a routine's run, or
  // a wake-up its agent booked, not what the user scheduled here.
  onItsOwn(conversationId: string, turnId: string): boolean {
    const run = this.startedBy(conversationId, turnId)
    return run !== null && (run.routineId != null || isWake(run))
  }

  cancelWake(conversationId: string, id: string): void {
    if (!this.wakes(conversationId).some((each) => each.id === id)) throw new Rejection('wake-not-found', '这条会话没有这个还没到点的叫醒')
    this.cancel(id)
  }

  // An empty message made while a plan waits is that plan's approval: it says which, so answering
  // the plan another way first drops it rather than telling the agent to start on it again.
  private withPlan(target: RequestedTarget): RequestedTarget {
    if (target.kind !== 'conversation') return target
    const { plan: _given, wake: _wake, nth: _nth, routineRunId: _run, ...rest } = target
    const plan = rest.text || rest.images?.length || rest.resumes ? null : this.deps.conversations.waitingPlanRequest?.(rest.conversationId) ?? null
    return plan ? { ...rest, plan } : rest
  }

  // A plan answered in the chat, by the user or another client, leaves its scheduled approval with
  // nothing to approve. The run's own answer comes once it is starting, so it is not one of these.
  observe(conversationId: string, items: readonly ChatItem[]): void {
    const answered = new Set(items.flatMap((item) => (item.kind === 'approval' && isPlanApproval(item) && item.resolution !== null ? [item.requestId] : [])))
    if (answered.size === 0) return
    this.cancelFor((run) => run.target.kind === 'conversation' && run.target.conversationId === conversationId && run.target.plan !== undefined && answered.has(run.target.plan), 'plan-answered')
  }

  // Core's own plan for a turn the usage limit stopped: resume it once the limit lifts, ahead of
  // whatever else the agent has lined up, since it is work the user was at. Where a conversation
  // run already waits, that run takes the limit over instead. resetsAt is when the agent said the
  // limit lifts; without it the next pass asks the usage reading. switchedTo: the account the agent
  // was moved to, which has quota, so the run goes on at once.
  // switchedTo: the account it goes on on; stopped: why core will not send it itself, kept settled
  // for the card to say so; held: a standalone resume left for the caller to start with runNow,
  // never folded into a conversation run the user scheduled separately.
  createResume(conversationId: string, limit: LimitRef, resetsAt: number | null, { switchedTo, stopped, held = false }: { switchedTo?: string; stopped?: string; held?: boolean } = {}): ScheduledRun {
    const target: ScheduledTarget = { kind: 'resume', conversationId, ...limit, ...(switchedTo ? { switchedTo } : {}) }
    const { title, agent } = this.describe(target)
    checkUnattended(agent)
    if (!held) {
      this.retireLimitCards(conversationId, 'superseded')
      const user = this.openFor(conversationId).find((run) => run.target.kind === 'conversation' && !isWake(run))
      if (user) {
        this.settle(user, { target: JSON.stringify({ ...user.target, resumes: limit }), limit_retired: 0 })
        this.limitChanged(user)
        return publicRun(this.found(user.id))
      }
    }
    // The limit may land before the resume that ran into it has even been marked started.
    const relimited = this.rows("WHERE status = 'starting' OR (status = 'started' AND settled_at > ?)", this.now() - RELIMIT_MS)
      .some((run) => run.target.kind === 'resume' && run.target.conversationId === conversationId)
    const notBefore = switchedTo ? null : relimited ? this.now() + UNKNOWN_RESET_MS : resetsAt === null ? null : resetsAt + GRACE_MS
    const first = this.db.prepare(`SELECT MIN(position) AS position FROM scheduled_runs WHERE ${OPEN}`).get()
    const id = this.insert(target, title, agent, notBefore, Number(first?.position ?? 1) - 1, resetsAt)
    if (stopped) {
      const run = this.found(id)
      this.settle(run, { status: 'cancelled', error: stopped, settled_at: this.now() })
      this.limitChanged(run)
      return publicRun(this.found(id))
    }
    if (!held) this.kick()
    return publicRun(this.found(id))
  }

  update(id: string, patch: { notBefore?: number | null; text?: string }): ScheduledRun {
    const run = this.waiting(id)
    const values: Record<string, SQLInputValue> = { check_at: null }
    if (patch.notBefore !== undefined) values.not_before = patch.notBefore
    if (patch.text !== undefined) {
      if (run.target.kind !== 'conversation') throw new Rejection('schedule-no-text', 'only a conversation run sends a message')
      values.target = JSON.stringify({ ...run.target, text: patch.text })
    }
    this.settle(run, values)
    this.kick()
    return publicRun(this.found(id))
  }

  // The open runs named go in this order, ahead of any not named.
  reorder(ids: readonly string[]): void {
    const open = this.rows(`WHERE ${OPEN} ORDER BY position`)
    const named = ids.flatMap((id) => open.filter((run) => run.id === id))
    const ordered = [...named, ...open.filter((run) => !ids.includes(run.id))]
    const move = this.db.prepare('UPDATE scheduled_runs SET position = ?, updated_at = ? WHERE id = ?')
    ordered.forEach((run, index) => move.run(index + 1, this.now(), run.id))
    this.announce()
  }

  // reason: why, for the list and the card; none for the user's plain cancel.
  cancel(id: string, reason: string | null = null): ScheduledRun {
    const run = this.waiting(id)
    this.settle(run, { status: 'cancelled', error: reason, settled_at: this.now() })
    if (run.target.kind === 'task') this.disableAutoRun(run.target.taskId)
    this.limitChanged(run)
    return publicRun(this.found(id))
  }

  // The user's run no longer answers the limit it took over; the limit is left to the user.
  unbind(id: string): ScheduledRun {
    const run = this.waiting(id)
    if (run.target.kind !== 'conversation' || !run.target.resumes) return publicRun(run)
    const { resumes, ...target } = run.target
    this.settle(run, { target: JSON.stringify(target) })
    this.deps.limitChanged(run.target.conversationId, resumes)
    return publicRun(this.found(id))
  }

  // Starts it now, not waiting for its time, its agent's quota or the agent's other runs: the user
  // may know better. Rejects with why it did not start.
  // Started by hand: the user asked for this one run, so a routine paused since goes all the same.
  private readonly byHand = new Set<string>()
  async runNow(id: string): Promise<ScheduledRun> {
    let run = this.waiting(id)
    if (this.autoRunBlocked(run)) throw new Rejection('dependencies-unfinished')
    if (run.target.kind === 'routine') {
      const agent = this.agentOf(run)
      if (agent && agent !== run.agent) {
        this.settle(run, { agent })
        run = this.found(id)
      }
    }
    if (!this.claim(run)) throw new Rejection('schedule-busy', 'this run is already starting')
    this.byHand.add(run.id)
    try {
      const failure = await this.attempt(run)
      if (failure) throw failure
    } finally {
      this.byHand.delete(run.id)
    }
    return publicRun(this.found(id))
  }

  clear(): void {
    // Quota resumes are needed to attribute a recovered turn to its routine until it settles, and
    // wake-ups to tell what a run waiting to be handed on came to.
    this.db.prepare(`DELETE FROM scheduled_runs WHERE NOT ${OPEN} AND routine_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM scheduled_runs AS run WHERE (run.handed_off = 1 OR run.home_noted = 1) AND run.id = json_extract(scheduled_runs.target, '$.routineRunId')
    ) AND NOT EXISTS (
      SELECT 1 FROM scheduled_runs AS run WHERE run.routine_id IS NOT NULL AND run.status IN ('starting', 'started')
        AND (run.finished_at IS NULL OR run.outcome = 'awaiting')
        AND run.conversation_id = json_extract(scheduled_runs.target, '$.conversationId')
        AND (json_extract(scheduled_runs.target, '$.kind') = 'resume' OR json_type(scheduled_runs.target, '$.resumes') = 'object')
    )`).run()
    this.announce()
  }

  // --- A routine's runs. The routine decides when one is due; these keep its runs.

  // The run for one occurrence of a routine, with the agent it spends; null when that occurrence
  // already has its run, so a routine moved on late, or twice, cannot start twice.
  insertRoutineRun(routine: Routine, dueAt: number, agent: AgentKind): ScheduledRun | null {
    checkUnattended(agent)
    return this.insertForRoutine(routine, dueAt, agent, 'waiting', null)
  }

  // An occurrence a routine let pass, and why, so the history says so.
  // precheck: what the routine's precheck came to, where that is why. Those may come every hour for
  // days, so only the latest few are kept, and what the runs in between did stays to be found.
  recordSkippedRun(routine: Routine, dueAt: number, reason: string, agent: AgentKind, precheck: RoutinePrecheckResult | null = null): ScheduledRun | null {
    const run = this.insertForRoutine(routine, dueAt, agent, 'cancelled', reason, precheck)
    if (run && precheck) {
      this.db.prepare(`DELETE FROM scheduled_runs WHERE routine_id = ? AND precheck IS NOT NULL AND id NOT IN (
        SELECT id FROM scheduled_runs WHERE routine_id = ? AND precheck IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT ?)`).run(routine.id, routine.id, KEPT_PRECHECK_SKIPS)
    }
    return run
  }

  // Whether a run of the routine still has to start, or has started and not ended: the next
  // occurrence waits for it. One waiting on the user (awaiting) has ended as far as this goes.
  // awaiting: such a run blocks too. Its agent is one that waits for the user, who may be long in
  // coming, and each occurrence opening another would fill the agent's places with runs waiting.
  hasBlockingRun(routineId: string, awaiting = false): boolean {
    const found = this.db.prepare(`SELECT COUNT(*) AS count FROM scheduled_runs WHERE routine_id = ?
      AND (${OPEN} OR (status = 'started' AND (finished_at IS NULL${awaiting ? " OR outcome = 'awaiting'" : ''})))`).get(routineId)
    return Number(found?.count ?? 0) > 0
  }

  // The routines' runs sent into a conversation that is none's own, an agent's home, and not settled
  // there yet, in the order they were sent: its turns go in that order too.
  routineRunsIn(conversationId: string): ScheduledRun[] {
    return this.rows("WHERE routine_id IS NOT NULL AND conversation_id = ? AND id <> conversation_id AND status IN ('starting', 'started') AND (finished_at IS NULL OR outcome = 'awaiting') ORDER BY created_at, rowid", conversationId).map(publicRun)
  }

  // Started runs of routines whose outcome is not settled: not ended, or ended on a question.
  unfinishedRoutineRuns(): ScheduledRun[] {
    return this.rows("WHERE routine_id IS NOT NULL AND status = 'started' AND (finished_at IS NULL OR outcome = 'awaiting')").map(publicRun)
  }

  // A routine's runs, newest first; `before` pages further back by created_at.
  runsFor(routineId: string, before: number | null, limit: number): ScheduledRun[] {
    return this.rows('WHERE routine_id = ? AND created_at < ? ORDER BY created_at DESC, rowid DESC LIMIT ?', routineId, before ?? Number.MAX_SAFE_INTEGER, limit).map(publicRun)
  }

  // Not one skipped for its precheck: the run before it, and what it waits on, is still the news.
  lastRunFor(routineId: string): ScheduledRun | null {
    const run = this.rows('WHERE routine_id = ? AND precheck IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1', routineId)[0]
    return run ? publicRun(run) : null
  }

  // Runs the user has yet to look at: ended, or never started.
  unreadCount(routineId: string): number {
    const found = this.db.prepare(`SELECT COUNT(*) AS count FROM scheduled_runs WHERE routine_id = ? AND ${UNREAD}`).get(routineId)
    return Number(found?.count ?? 0)
  }

  // How a routine run's turn ended. Only a run not yet settled, or settled on a question, takes
  // it: a turn replayed from the log changes nothing, and an answered question's outcome is the
  // user's to look at again. A turn may end before the start that sent it has been written down.
  // quiet: it had nothing to say, so there is nothing for the user to look at, unless it asks them.
  markFinished(id: string, outcome: RoutineOutcome, at: number, error: string | null = null, result: string | null = null, quiet: 'quiet' | 'asks' | null = null): boolean {
    const changed = this.db.prepare(`UPDATE scheduled_runs
      SET finished_at = ?, outcome = ?, error = COALESCE(?, error), result = COALESCE(?, result), quiet = ?,
        seen_at = CASE WHEN ? THEN ? WHEN outcome = 'awaiting' AND ? <> 'awaiting' THEN NULL ELSE seen_at END, updated_at = ?
      WHERE id = ? AND routine_id IS NOT NULL AND status IN ('starting', 'started') AND (finished_at IS NULL OR outcome = 'awaiting')`)
      .run(at, outcome, error, result, quiet === 'quiet' ? QUIET : quiet === 'asks' ? QUIET_BUT_ASKS : 0, Number(quiet === 'quiet'), at, outcome, this.now(), id).changes === 1
    if (changed) this.deps.routines.runChanged(publicRun(this.found(id)))
    return changed
  }

  // Whether the run's own turn had nothing to say, told of or not.
  saidNothing(id: string): boolean {
    return Number(this.db.prepare('SELECT quiet FROM scheduled_runs WHERE id = ?').get(id)?.quiet ?? 0) !== 0
  }

  // A run that had nothing to say has, after all, by a wake-up its agent booked: told of as one that
  // ended then.
  speakUp(id: string, outcome: 'completed' | 'failed', at: number, error: string | null, result: string | null): boolean {
    const changed = this.db.prepare(`UPDATE scheduled_runs SET quiet = 0, outcome = ?, finished_at = ?, error = ?, result = ?, seen_at = NULL, updated_at = ?
      WHERE id = ? AND quiet = ${QUIET} AND outcome = 'completed'`).run(outcome, at, error, result, this.now(), id).changes === 1
    if (changed) this.deps.routines.runChanged(publicRun(this.found(id)))
    return changed
  }

  // A run settled by its turn waits on the user again: a member it delegated to asks for them.
  // Told of as new, as a run that comes to wait is; settled again once the member goes on.
  reopenAwaiting(id: string): boolean {
    const changed = this.db.prepare(`UPDATE scheduled_runs SET outcome = 'awaiting', quiet = 0, seen_at = NULL, updated_at = ?
      WHERE id = ? AND routine_id IS NOT NULL AND status = 'started' AND finished_at IS NOT NULL AND outcome IN ('completed', 'failed')`)
      .run(this.now(), id).changes === 1
    if (changed) this.deps.routines.runChanged(publicRun(this.found(id)))
    return changed
  }

  // Registers that a routine run is to be handed on, at the moment it settles well (RoutineService).
  // Only a run whose routine named a handoff then is registered, so turning a handoff on later never
  // picks up older runs. 0 = not registered, 1 = registered and awaiting its task, 2 = handed on.
  registerHandoff(id: string): boolean {
    return this.db.prepare('UPDATE scheduled_runs SET handed_off = 1, updated_at = ? WHERE id = ? AND handed_off = 0')
      .run(this.now(), id).changes === 1
  }

  // Lets a registered run go (RoutineService): its routine no longer hands runs on, so it is never
  // picked up again, even if a handoff is turned on later.
  unregisterHandoff(id: string): boolean {
    return this.db.prepare('UPDATE scheduled_runs SET handed_off = 0, updated_at = ? WHERE id = ? AND handed_off = 1')
      .run(this.now(), id).changes === 1
  }

  // A task-creation link that marks the handoff done in the very transaction that stores the task
  // (RoutineService passes it to tasks.create). The task row and handed_off = 2 commit together, so
  // core stopping on either side of the create leaves either both or neither — never a task without
  // the mark (which would make a second task) or the mark without a task (which would lose the result).
  handoffLink(id: string): TaskCreationLink {
    return { id: randomUUID(), write: (db) => {
      const changed = db.prepare('UPDATE scheduled_runs SET handed_off = 2, updated_at = ? WHERE id = ? AND handed_off = 1')
        .run(this.now(), id)
      if (changed.changes !== 1) throw new Rejection('handoff-taken', '这次运行已移交')
    } }
  }

  // Runs registered for a handoff whose task has not been made yet. Only runs registered when they
  // settled are here; a run from before a handoff was turned on stays at 0 and is never picked up.
  pendingHandoffs(): ScheduledRun[] {
    return this.rows(`WHERE routine_id IS NOT NULL AND status = 'started' AND finished_at IS NOT NULL
      AND outcome = 'completed' AND handed_off = 1`).map(publicRun)
  }

  // The same for runs to be noted in their agent's home conversation, however they ended, one that
  // never started included: registered as the run ends, and seen to once, noted or not.
  registerHomeNote(id: string): boolean {
    return this.db.prepare('UPDATE scheduled_runs SET home_noted = 1 WHERE id = ? AND home_noted = 0').run(id).changes === 1
  }

  settleHomeNote(id: string): void {
    this.db.prepare('UPDATE scheduled_runs SET home_noted = 2 WHERE id = ?').run(id)
  }

  pendingHomeNotes(): ScheduledRun[] {
    return this.rows("WHERE home_noted = 1 AND (status = 'failed' OR (status = 'started' AND finished_at IS NOT NULL AND outcome <> 'awaiting'))").map(publicRun)
  }

  dismiss(id: string): void {
    const run = this.found(id)
    if (run.routineId) {
      this.markSeen(id)
      return
    }
    const at = this.now()
    const changed = this.db.prepare("UPDATE scheduled_runs SET seen_at = ?, updated_at = ? WHERE id = ? AND status = 'failed' AND seen_at IS NULL").run(at, at, id).changes > 0
    if (changed) this.announce()
  }

  // Looking at a run sent into an agent's home conversation is looking at every run that ended
  // there: they are read in the one conversation.
  markSeen(id: string): boolean {
    const at = this.now()
    const changed = this.db.prepare(`UPDATE scheduled_runs SET seen_at = ?, updated_at = ? WHERE ${UNREAD} AND (id = ?
      OR (routine_id IS NOT NULL AND id <> conversation_id AND conversation_id = (SELECT conversation_id FROM scheduled_runs WHERE id = ? AND id <> conversation_id)))`)
      .run(at, at, id, id).changes > 0
    if (changed) this.deps.routines.runChanged(publicRun(this.found(id)))
    return changed
  }

  markConversationSeen(id: string): boolean {
    return this.db.prepare(`UPDATE scheduled_runs SET seen_at = ?, updated_at = ? WHERE conversation_id = ? AND routine_id IS NOT NULL AND ${UNREAD}`)
      .run(this.now(), this.now(), id).changes > 0
  }

  markAllSeen(routineId: string): boolean {
    return this.db.prepare(`UPDATE scheduled_runs SET seen_at = ?, updated_at = ? WHERE routine_id = ? AND ${UNREAD}`).run(this.now(), this.now(), routineId).changes > 0
  }

  find(id: string): ScheduledRun | null {
    const run = this.rows('WHERE id = ?', id)[0]
    return run ? publicRun(run) : null
  }

  // A resume names the limit it answered, so a chain of resumes still settles the original run.
  routineRunForTurn(conversationId: string, turnId: string): ScheduledRun | null {
    const run = this.startedBy(conversationId, turnId)
    return run?.routineId ? run : null
  }

  private startedBy(conversationId: string, turnId: string): ScheduledRun | null {
    const prefix = 'turn:schedule:'
    if (!turnId.startsWith(prefix)) return null
    let run = this.find(turnId.slice(prefix.length))
    while (run && conversationOf(run) === conversationId) {
      const limit = run.routineId ? null : limitOf(run.target)
      if (!limit?.itemId.startsWith('limit:schedule:')) return run
      run = this.find(limit.itemId.slice('limit:schedule:'.length))
    }
    return null
  }

  // The routine's runs still waiting go; one starting finds the routine gone or paused itself.
  cancelRoutineRuns(routineId: string, reason: string): void {
    this.cancelFor((run) => run.target.kind === 'routine' && run.target.routineId === routineId, reason)
  }

  // A deleted routine takes its history with it; a run still open settles on its own.
  deleteRoutineRuns(routineId: string): void {
    this.db.prepare(`DELETE FROM scheduled_runs WHERE routine_id = ? AND NOT ${OPEN}`).run(routineId)
  }

  private insertForRoutine(routine: Routine, dueAt: number, agent: AgentKind, status: 'waiting' | 'cancelled', error: string | null, precheck: RoutinePrecheckResult | null = null): ScheduledRun | null {
    const id = randomUUID()
    const at = this.now()
    const target: ScheduledTarget = { kind: 'routine', routineId: routine.id }
    const inserted = this.db.prepare(`INSERT OR IGNORE INTO scheduled_runs
      (id, target, title, agent, not_before, position, status, error, settled_at, routine_id, due_at, precheck, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, JSON.stringify(target), routine.title, agent, this.lastPosition() + 1, status, error, status === 'waiting' ? null : at, routine.id, dueAt, precheck && JSON.stringify(precheck), at, at)
      .changes === 1
    if (!inserted) return null
    if (status === 'waiting') this.announce()
    const run = publicRun(this.found(id))
    this.deps.routines.runChanged(run)
    return run
  }

  // The runs still to go on in a conversation, in order.
  openFor(conversationId: string): LimitRun[] {
    return this.rows(`WHERE ${OPEN} AND json_extract(target, '$.conversationId') = ? ORDER BY position`, conversationId)
  }

  // The latest run that answers this limit, whichever way; null when core never planned for it.
  runForLimit(limit: LimitRef): LimitRun | null {
    return this.rows(`WHERE ((json_extract(target, '$.kind') = 'resume' AND json_extract(target, '$.stageId') = ? AND json_extract(target, '$.itemId') = ?)
      OR (json_extract(target, '$.resumes.stageId') = ? AND json_extract(target, '$.resumes.itemId') = ?))
      ORDER BY created_at DESC, rowid DESC LIMIT 1`, limit.stageId, limit.itemId, limit.stageId, limit.itemId)[0] ?? null
  }

  // The user went on in the conversation themselves (a message, a stop): a resume from before
  // would now continue out of nowhere. One the user scheduled stays. A limit the user's own action
  // ran into comes after `since`, and stays.
  // A run that started there before no longer holds its agent: the turns now are the user's.
  userActed(conversationId: string, since: number): void {
    this.userSeen(conversationId)
    this.retireLimitCards(conversationId, 'user-continued', since)
    const released = this.db.prepare(`UPDATE scheduled_runs SET released_at = ?, updated_at = ?
      WHERE status = 'started' AND released_at IS NULL AND conversation_id = ? AND settled_at < ?`).run(since, this.now(), conversationId, since).changes
    if (released > 0) this.kick()
  }

  // A card stops offering to continue once the conversation moves past it. Keep the outcome
  // of settled attempts and any message the user scheduled independently.
  private retireLimitCards(conversationId: string, reason: 'superseded' | 'user-continued', before = Number.MAX_SAFE_INTEGER): void {
    const runs = this.rows(`WHERE json_extract(target, '$.conversationId') = ? AND created_at < ?
      AND limit_retired = 0 AND status <> 'started'
      AND (json_extract(target, '$.kind') = 'resume' OR json_type(target, '$.resumes') = 'object')`, conversationId, before)
    let cancelled = false
    for (const run of runs) {
      if (run.target.kind === 'resume' && run.status === 'waiting') {
        this.settle(run, { limit_retired: 1, status: 'cancelled', error: reason, settled_at: this.now() }, false)
        cancelled = true
      } else this.settle(run, { limit_retired: 1 }, false)
      this.limitChanged(run)
    }
    if (cancelled) this.announce()
  }

  // Handing off changes who answers; the old agent's limit is no longer the conversation's.
  // One put away has no use for the wake-ups its agent booked.
  conversationChanged(conversation: Pick<Conversation, 'id' | 'agent' | 'archivedAt'>): void {
    if (conversation.archivedAt != null) this.cancelWakes(conversation.id, 'wake-archived')
    this.cancelFor((run) => run.target.kind === 'resume' && run.target.conversationId === conversation.id && run.agent !== conversation.agent, 'agent-changed')
  }

  // A task started by hand, or deleted, has nothing left for its run to start; its chat resumes
  // only while the task is planned or worked on, and is woken by its agent until the task is over.
  taskChanged(task: Pick<Task, 'id' | 'status' | 'conversationId'>): void {
    if (this.stopped) return
    if (task.status !== 'pending') this.cancelFor((run) => run.target.kind === 'task' && run.target.taskId === task.id, 'task-started')
    if (task.conversationId && task.status !== 'pending' && task.status !== 'running') {
      const { conversationId } = task
      this.cancelFor((run) => run.target.kind === 'resume' && run.target.conversationId === conversationId, 'task-finished')
    }
    // Handed in, it may still be woken: what it waits on may bring it back to work.
    if (task.conversationId && isTaskOver(task.status)) this.cancelWakes(task.conversationId, 'task-finished')
    const current = this.deps.tasks.get(task.id)
    if (!current?.autoRun || current.dependsOn.length === 0) {
      this.cancelFor((run) => run.target.kind === 'task' && run.target.taskId === task.id && Boolean(run.target.afterDependencies), 'auto-run-cancelled')
    }
    if (this.deps.tasks.autoRuns) this.kick()
  }

  private cancelWakes(conversationId: string, reason: string): void {
    this.cancelFor((run) => isWake(run) && conversationOf(run) === conversationId, reason)
  }

  taskDeleted(id: string): void {
    this.cancelFor((run) => run.target.kind === 'task' && run.target.taskId === id, 'task-not-found')
  }

  conversationDeleted(id: string): void {
    this.cancelFor((run) => conversationOf(run) === id, 'conversation-not-found')
  }

  // Tries what is due. One pass at a time: a slow start must not be raced by the next tick. One
  // asked for meanwhile runs once that pass is over, so a run just made or changed is not missed.
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.ticking) {
      // Whoever asked for the pass under way hears of its failure; the one after it runs all the same.
      this.queued ??= this.ticking.catch(() => {}).then(() => {
        this.queued = null
        return this.tick()
      })
      return this.queued
    }
    this.ticking = Promise.resolve().then(() => this.pass()).finally(() => {
      this.ticking = null
    })
    return this.ticking
  }

  // Fire-and-forget ticks must not become unhandled rejections: one failed pass used to take core
  // down, and the next start retried the same due routine a minute later.
  kick(): void {
    void this.tick().catch((error) => console.error('[antumi-core] schedule pass failed', error))
  }

  quotaRestored(agent: AgentKind): void {
    this.db.prepare(`UPDATE scheduled_runs SET check_at = NULL,
      not_before = CASE WHEN json_extract(target,'$.kind') = 'resume' AND not_before = resets_at + ? THEN NULL ELSE not_before END,
      resets_at = NULL WHERE status = 'waiting' AND agent = ? AND (resets_at IS NOT NULL OR error IS NULL)`).run(GRACE_MS, agent)
    this.kick()
  }

  private async pass(): Promise<void> {
    if (this.stopped) return
    this.syncAutoRuns()
    // Routines first: what came due is a run by the time runs are looked at.
    await this.deps.routines.pass()
    if (this.stopped) return
    const now = this.now()
    if (this.deps.beforeQuotaWait) {
      const checked = new Set<AgentKind>()
      for (const run of this.rows("WHERE status = 'waiting' ORDER BY position")) {
        const quotaDelay = run.target.kind === 'resume' && run.resetsAt !== null && run.notBefore === run.resetsAt + GRACE_MS
        if ((!quotaDelay && run.notBefore !== null && run.notBefore > now) || this.autoRunBlocked(run)) continue
        const { onProvider, account } = this.routeOf(run)
        if (onProvider) continue
        if (run.target.kind === 'task' && this.deps.tasks.scheduleBlocker(run.target.taskId)) continue
        const agent = this.agentOf(run)
        // Another account or a reset is for the quota every model shares, so no model is named.
        // Both act on the active account, so a run given another waits for them only while its own is used up too.
        if (agent && !checked.has(agent) && this.exhausted(agent, null) && (!account || this.exhausted(agent, null, account)) && !this.holder(agent)) {
          checked.add(agent)
          await this.deps.beforeQuotaWait(agent)
          if (this.stopped) return
        }
      }
    }
    const due = this.rows("WHERE status = 'waiting' AND (not_before IS NULL OR not_before <= ?) AND (check_at IS NULL OR check_at <= ?) ORDER BY position", now, now)
      .filter((run) => !this.autoRunBlocked(run))
    if (due.length === 0) return
    // Only a reading taken now tells whether a quota has really reset; only of the agents about to spend theirs.
    const spending = new Set(due.flatMap((run) => { const agent = this.agentOf(run); return agent && !this.routeOf(run).onProvider ? [agent] : [] }))
    if (spending.size > 0) await this.deps.usage.refresh(spending).catch(() => [])
    if (this.stopped) return
    // An agent goes on with one run at a time, unless it has quota to spare; even then one starts
    // a pass, so the next reading counts it. The run each agent's next waits behind:
    const held = new Map<AgentKind, Row>()
    for (const run of due) {
      if (this.autoRunBlocked(run)) continue
      const agent = this.agentOf(run)
      if (agent === null) {
        this.settle(run, { status: 'cancelled', error: this.goneReason(run), settled_at: this.now() })
        this.limitChanged(run)
        continue
      }
      if (!agentDescriptor(agent).capabilities.unattended) {
        this.settle(run, { status: 'failed', error: 'agent-unattended-unsupported', settled_at: this.now() })
        this.limitChanged(run)
        continue
      }
      // Every run of an agent whose quota, or whose model's own, is used up waits for the reset, and
      // says when it is; one on a model provider spends the provider's, not the agent's.
      const { onProvider, model, account } = this.routeOf(run)
      const exhausted = onProvider ? null : this.exhausted(agent, model, account)
      if (exhausted) {
        const { resetsAt, model: cap } = exhausted
        const refills = this.refilledAt.get(quotaKey(agent, account)) ?? new Map<string | null, number>()
        this.refilledAt.set(quotaKey(agent, account), refills.set(cap, Math.max(refills.get(cap) ?? 0, resetsAt ?? this.now())))
        const recheck = this.now() + UNKNOWN_RESET_MS
        const reset = resetsAt !== null && resetsAt > this.now() ? resetsAt + GRACE_MS : recheck
        // A model's own cap holds only while the run is on that model, which the user may change.
        this.settle(run, { agent, resets_at: resetsAt, held_by: null, check_at: cap === null ? reset : Math.min(reset, recheck) })
        this.limitChanged(run)
        continue
      }
      const holder = held.get(agent) ?? (this.spare(agent, model, account) ? null : this.holder(agent))
      if (holder) {
        held.set(agent, holder)
        this.holdBehind(run, holder.title)
        continue
      }
      const conversationId = run.target.kind === 'task'
        ? this.deps.tasks.get(run.target.taskId)?.conversationId
        : run.target.kind === 'routine' ? this.homeOf(run.target.routineId) ?? this.routineConversationId(run) : run.target.conversationId
      if (!this.deps.conversations.capacityAvailable(agent, conversationId)) {
        this.holdBehind(run, null)
        continue
      }
      held.set(agent, run)
      // The row, not this copy, carries the agent chosen now: the start reads it back.
      const current = agent === run.agent ? run : (this.settle(run, { agent }), this.found(run.id))
      if (this.claim(current)) await this.attempt(current)
    }
  }

  // Why a run has nothing left to spend an agent on.
  private goneReason(run: Row): string {
    const { target } = run
    if (target.kind === 'task') return 'task-not-found'
    if (target.kind === 'routine') return this.deps.routines.get(target.routineId) ? 'conversation-not-found' : 'routine-not-found'
    return 'conversation-not-found'
  }

  // Returns why the start did not go through, or null once it did.
  private async attempt(run: Row): Promise<Rejection | Error | null> {
    try {
      const conversationId = await this.fire(run)
      this.settle(run, { status: 'started', conversation_id: conversationId, settled_at: this.now(), error: null })
      this.limitChanged(run)
      return null
    } catch (thrown) {
      const error = thrown instanceof Error ? thrown : new Error(String(thrown))
      const reason = error instanceof Rejection ? error.reason : error.message
      if (run.target.kind === 'resume' && this.found(run.id).limitRetired) {
        this.settle(run, { status: 'cancelled', error: reason, settled_at: this.now() })
        this.limitChanged(run)
        return error
      }
      if (run.target.kind === 'routine' && reason === 'previous-running') {
        this.settle(run, { status: 'cancelled', error: reason, settled_at: this.now() })
        return error
      }
      if (reason === 'agent-capacity' || reason === 'run-in-progress') {
        this.settle(run, { status: 'waiting', error: reason, check_at: this.now() + TICK_MS })
        this.limitChanged(run)
        return error
      }
      if (run.target.kind === 'task' && run.target.afterDependencies && (reason === 'dependencies-unfinished' || reason === 'planning')) {
        this.settle(run, { status: 'waiting', error: null, check_at: null })
        return error
      }
      const attempts = run.attempts + 1
      if ((error instanceof Rejection && !TRANSIENT.has(error.reason)) || attempts >= MAX_ATTEMPTS) {
        this.settle(run, { status: 'failed', attempts, error: reason, settled_at: this.now() })
      } else {
        this.settle(run, { status: 'waiting', attempts, error: reason, check_at: this.now() + (BACKOFF_MS[attempts - 1] ?? UNKNOWN_RESET_MS) })
      }
      this.limitChanged(run)
      return error
    }
  }

  private memory: InstructionMemory | null = null
  setMemory(memory: InstructionMemory): void { this.memory = memory }
  // What the run asks, with what the memory store has on it. A run tried again is not asked about twice.
  private recalled(conversationId: string, text: string, run: Row, references?: ChatReference[]): Promise<{ text: string; references?: ChatReference[] }> {
    return withAsked(this.memory?.instructed(conversationId, text, scheduleRef(run)), text, references)
  }

  // Starts the run; resolves to the conversation it went on in.
  private async fire(run: Row): Promise<string | null> {
    const mode = this.deps.mode()
    const bypass = mode === 'bypass' ? true : undefined
    const { target } = run
    if (target.kind === 'task') {
      if (target.afterDependencies) {
        const current = this.deps.tasks.get(target.taskId)
        if (!current?.autoRun || current.dependsOn.length === 0) throw new Rejection('auto-run-cancelled')
        if (this.autoRunBlocked(run)) throw new Rejection('chat-busy')
      }
      const task = await this.deps.tasks.start(target.taskId, bypass, mode)
      return task.conversationId
    }
    if (target.kind === 'routine') return this.fireRoutine(run, target.routineId, mode, bypass)
    const conversation = this.deps.conversations.get(target.conversationId)
    const { taskId } = conversation
    if (target.kind === 'resume') {
      if (conversation.squadRunId) throw new Rejection('squad-managed')
      if (run.agent === 'workbuddy') {
        const item = this.deps.conversations.chatItem?.(conversation.id, target.stageId, target.itemId)
        if (item?.kind === 'usageLimit' && item.rateLimited) throw new Rejection('usage-limit-settled')
      }
      // As the user would: the agent readied as it was, then told to go on, on the account its
      // agent is on now where the limit moved it.
      await this.deps.conversations.leaveSpentAccount?.(conversation.id)
      if (taskId) await this.deps.tasks.resumeChat(taskId)
      else await this.deps.conversations.continue(conversation.id)
      if (this.found(run.id).limitRetired) throw new Rejection('usage-limit-settled', 'this usage limit is no longer waiting')
      await this.deps.conversations.send(conversation.id, CONTINUE_TEXT, [], false, false, scheduleRef(run))
      return conversation.id
    }
    const rule = conversationRunRule(target, this.deps.conversations.permissionModeOf?.(conversation.id) ?? null, mode)
    if (rule.kind === 'kept') {
      // One handed in goes back to work with it, whether or not its agent still runs.
      if (taskId && this.deps.tasks.get(taskId)?.status === 'review') await this.deps.tasks.resumeChat(taskId)
      const goOn = () => taskId ? this.deps.tasks.resumeChat(taskId) : this.deps.conversations.continue(conversation.id)
      await this.deps.conversations.runScheduled(conversation.id, target.text, [], 'acceptEdits', goOn, scheduleRef(run), undefined, false, { permission: rule.permission, waits: true, wake: true })
      return conversation.id
    }
    const ready = taskId
      ? () => this.deps.tasks.resumeChat(taskId, bypass)
      : () => this.deps.conversations.continue(conversation.id, bypass)
    // A run that took a limit over continues the stopped turn, not the plan.
    const text = target.text || (target.resumes ? CONTINUE_TEXT : '')
    // Asked about what the user wrote alone: going on after a limit is Antumi's to say.
    const said = target.text ? await this.recalled(conversation.id, text, run, target.references) : { text, references: target.references }
    await this.deps.conversations.runScheduled(conversation.id, said.text, target.images ?? [], mode, ready, scheduleRef(run), said.references)
    return conversation.id
  }

  // The run records its conversation before the first message, so a retry or a restart can
  // check the receipt there. Independent runs have always used their own id for the chat.
  private async fireRoutine(run: Row, routineId: string, mode: UnattendedMode, bypass: true | undefined): Promise<string> {
    const routine = this.deps.routines.get(routineId)
    if (!routine) throw new Rejection('routine-not-found')
    // One left queued as the routine was paused does not go; one the user starts by hand does.
    if (!routine.enabled && !this.byHand.has(run.id)) throw new Rejection('routine-paused')
    const previous = run.conversationId ? this.conversation(run.conversationId) : null
    // An edit can redirect an unsent retry. Check the old chat before moving the message.
    if (previous && this.deps.conversations.sentRef(previous.id, scheduleRef(run), run.createdAt, false, true)) {
      if (previous.agent !== run.agent) this.settle(run, { agent: previous.agent })
      return previous.id
    }
    const { target } = routine
    if (target.kind === 'profile') return this.fireProfileRoutine(run, routine, target)
    const id = this.routineConversationId(run, routine)
    const reuse = id !== run.id
    const existing = this.conversation(id)
    if (existing?.archivedAt != null) throw new Rejection('conversation-archived')
    if (reuse && existing && existing.routineId !== routineId) throw new Rejection('conversation-not-found')
    if (!existing) {
      const permissionMode = await this.deps.conversations.unattendedStartMode(run.agent, mode, target.model, target.modelProvider ?? undefined)
      await this.deps.conversations.create(run.agent, target.projectPaths, bypass,
        { permissionMode, model: target.model, effort: target.effort, modelProvider: target.modelProvider ?? undefined, deferStart: reuse },
        { id: routine.id, title: reuse ? routine.title : routineRunTitle(routine.title, this.now()) }, id)
    }
    if (run.conversationId !== id) this.settle(run, { conversation_id: id })
    const ready = () => this.deps.conversations.continue(id, bypass)
    const said = await this.recalled(id, target.text, run)
    await this.deps.conversations.runScheduled(id, said.text, target.images ?? [], mode, ready, scheduleRef(run), said.references, reuse, undefined, false, routine.title)
    return id
  }

  // The same for a routine that runs a saved agent: the conversation is the agent's, with its
  // instructions, memory and model, and goes as the user holds the agent (routineProfileRun). The
  // agent is read now too: archived or changed since the routine was saved, the run fails saying so
  // rather than going on as a bare agent would.
  private async fireProfileRoutine(run: Row, routine: Routine, target: RoutineProfileTarget): Promise<string> {
    const profile = this.deps.profiles?.saved(target.profileId) ?? null
    const openHome = this.deps.profiles?.openHome
    const blocker = checkRoutineProfile(profile, target, Boolean(openHome))
    if (!profile || blocker) throw new Rejection(blocker ?? 'profile-not-found')
    const how = routineProfileRun(profile, target)
    const model = profile.model ?? undefined
    const modelProvider = profile.modelProvider ?? undefined
    const permission = how.kind === 'waits' ? await this.deps.profiles?.heldMode(profile) ?? how.mode
      : await this.deps.conversations.unattendedStartMode(profile.agent, 'bypass', model, modelProvider)
    const bypass = how.kind === 'allowed' ? true : undefined
    // One that only reads, or a run asked to only look, is told so in its message: no mode holds it.
    const lookOnly = routineReads(profile, target)
    // Into the agent's home conversation, which is there already or opened now and goes on after
    // the run, the message waiting its turn behind whatever the agent is at; or into the routine's
    // own conversation where it reuses one; or into one of the run's own, under the run's id, so a
    // start tried again finds the one it made.
    let conversationId = this.routineConversationId(run, routine)
    let reuse = false
    if (target.into === 'home' && openHome) conversationId = (await openHome(profile.id)).id
    else {
      reuse = conversationId !== run.id
      const existing = this.conversation(conversationId)
      if (existing?.archivedAt != null) throw new Rejection('conversation-archived')
      if (reuse && existing && existing.routineId !== routine.id) throw new Rejection('conversation-not-found')
      if (!existing) {
        await this.deps.conversations.create(profile.agent, target.projectPaths, bypass,
          { permissionMode: permission, model, effort: profile.effort ?? undefined, modelProvider, profile, deferStart: reuse },
          { id: routine.id, title: reuse ? routine.title : routineRunTitle(routine.title, this.now()) }, conversationId)
      }
    }
    if (run.conversationId !== conversationId) this.settle(run, { conversation_id: conversationId })
    const ready = () => this.deps.conversations.continue(conversationId, bypass)
    const said = await this.recalled(conversationId, target.text, run)
    await this.deps.conversations.runScheduled(conversationId, said.text, target.images ?? [], how.kind === 'allowed' ? how.mode : 'acceptEdits', ready, scheduleRef(run), said.references, reuse,
      how.kind === 'waits' ? { permission, waits: true } : undefined, lookOnly, routine.title)
    return conversationId
  }

  // The home conversation a routine's runs go into, where it has one open: an agent already up
  // there takes no further place.
  private homeOf(routineId: string): string | null {
    const target = this.deps.routines.get(routineId)?.target
    return target?.kind === 'profile' && target.into === 'home' ? this.deps.profiles?.saved(target.profileId)?.homeConversationId ?? null : null
  }

  // Where a run core was starting when it stopped went on, or undefined when it did not.
  private startedIn(run: Row): string | null | undefined {
    const { target } = run
    if (target.kind === 'task') {
      const task = this.deps.tasks.get(target.taskId)
      return task && task.status !== 'pending' ? task.conversationId : undefined
    }
    // A routine's run went on in a conversation of its own, under its id, or in an agent's home.
    const conversationId = target.kind === 'routine' ? run.conversationId ?? run.id : target.conversationId
    try {
      // A resume from before resumes were scheduled runs went out under its old name.
      const refs = target.kind === 'resume' ? [scheduleRef(run), `usage-limit:${run.id}`] : [scheduleRef(run)]
      return refs.some((ref) => this.deps.conversations.sentRef(conversationId, ref, run.createdAt)) ? conversationId : undefined
    } catch {
      return undefined
    }
  }

  private describe(target: Exclude<ScheduledTarget, { kind: 'routine' }>): { title: string; agent: AgentKind } {
    if (target.kind === 'task') {
      const task = this.deps.tasks.get(target.taskId)
      if (!task) throw new Rejection('task-not-found')
      if (!task.agent) throw new Rejection('missing-agent')
      return { title: task.title, agent: task.agent }
    }
    const conversation = this.deps.conversations.get(target.conversationId)
    return { title: conversation.title, agent: conversation.agent }
  }

  private insert(target: ScheduledTarget, title: string, agent: AgentKind, notBefore: number | null, position: number, resetsAt: number | null = null): string {
    const id = randomUUID()
    const at = this.now()
    this.db.prepare(`INSERT INTO scheduled_runs (id, target, title, agent, not_before, resets_at, position, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`)
      .run(id, JSON.stringify(target), title, agent, notBefore, resetsAt, position, at, at)
    this.announce()
    const run = this.found(id)
    this.limitChanged(run)
    return id
  }

  private lastPosition(): number {
    const last = this.db.prepare('SELECT MAX(position) AS position FROM scheduled_runs').get()
    return Number(last?.position ?? 0)
  }

  private routineConversationId(run: Row, routine = run.target.kind === 'routine' ? this.deps.routines.get(run.target.routineId) : null): string {
    return routine?.conversationId ?? run.id
  }

  // Whose quota the run spends now: a conversation may have been handed to the other agent. A
  // routine run that has opened its conversation is that agent's for good; before that, an
  // 'auto' routine is given whichever has quota now, each pass anew.
  private agentOf(run: Row): AgentKind | null {
    const { target } = run
    if (target.kind === 'task') return this.deps.tasks.get(target.taskId)?.agent ?? null
    if (target.kind === 'routine') {
      const routine = this.deps.routines.get(target.routineId)
      if (!routine) return null
      const existing = this.conversation(this.routineConversationId(run, routine))
      return existing?.agent ?? this.deps.routines.pickAgent(routine)
    }
    return this.conversation(target.conversationId)?.agent ?? null
  }

  // The run of this agent still at work, if any: the next waits for its turn to end. Once the user
  // carries its conversation on, the turns there are theirs and hold nothing.
  private holder(agent: AgentKind): Row | null {
    return this.rows("WHERE status = 'started' AND agent = ? AND settled_at > ? AND released_at IS NULL", agent, this.now() - HOLD_MS)
      .find((run) => run.conversationId !== null && this.conversation(run.conversationId)?.chat?.turn === 'running') ?? null
  }

  // Whether the agent's quota has room for runs side by side: a fresh reading of it, well clear of
  // the cap, and not just back from used up. A cap on another model says nothing of this one.
  private spare(agent: AgentKind, model: string | null, account: string | null): boolean {
    const now = this.now()
    const verdict = quotaVerdict(this.reading(agent, account), now, model)
    if (verdict.state !== 'ok' || verdict.stale || !verdict.window || usageLevel(verdict.window.usedPercent) !== 'normal') return false
    return [...this.refilledAt.get(quotaKey(agent, account)) ?? []].every(([cap, at]) => !capCounts(cap, model) || now - at >= REFILL_MS)
  }

  // Says which run this one waits behind, writing only a change: the pass runs every minute.
  private holdBehind(run: Row, title: string | null): void {
    if ((run.heldBy ?? null) !== title) this.settle(run, { held_by: title })
  }

  // Whether the run goes to a model provider, the account chosen for its conversation (null: the
  // agent's active one), and the model it runs on (null: the agent's default):
  // as its conversation does, or as the task or routine it starts is set to, or its saved agent. A
  // task starts on the model picked for it, whatever its planning ran on.
  private routeOf(run: Row): { onProvider: boolean; model: string | null; account: string | null } {
    const { target } = run
    const task = target.kind === 'task' ? this.deps.tasks.get(target.taskId) : null
    const conversationId = target.kind === 'task' ? task?.conversationId : target.kind === 'routine' ? this.homeOf(target.routineId) ?? this.routineConversationId(run) : target.conversationId
    const conversation = conversationId ? this.conversation(conversationId) : null
    const routine = target.kind === 'routine' ? this.deps.routines.get(target.routineId)?.target : null
    const profileId = task?.profileId ?? (routine?.kind === 'profile' ? routine.profileId : null)
    const profile = profileId ? this.deps.profiles?.saved(profileId) : null
    const set = task?.launch ?? (routine?.kind === 'new' ? routine : null)
    if (conversation) {
      // null picks the default over what the conversation ran on.
      const model = task && (task.launch.model !== undefined || profile) ? task.launch.model ?? profile?.model : conversation.chatOptions?.model
      const account = task && task.agent !== conversation.agent ? null : conversation.chatOptions?.account
      return { onProvider: Boolean(conversation.modelProvider), model: model ?? null, account: account ?? null }
    }
    return { onProvider: Boolean(profile?.modelProvider ?? set?.modelProvider), model: set?.model ?? profile?.model ?? null, account: null }
  }

  // The used-up quota that holds back a run on this model: when it resets, and the one model it caps.
  private exhausted(agent: AgentKind, model: string | null, account: string | null = null): { resetsAt: number | null; model: string | null } | null {
    const { state, window } = quotaVerdict(this.reading(agent, account), this.now(), model)
    return state === 'exhausted' ? { resetsAt: window?.resetsAt ?? null, model: window?.model ?? null } : null
  }

  private reading(agent: AgentKind, account: string | null): AgentUsage | undefined {
    return this.deps.usage.list(account ? { agent, account } : undefined).find((usage) => usage.agent === agent)
  }

  private cancelFor(matches: (run: Row) => boolean, reason: string): void {
    const runs = this.rows("WHERE status = 'waiting'").filter(matches)
    for (const run of runs) {
      this.settle(run, { status: 'cancelled', error: reason, settled_at: this.now() }, false)
      this.limitChanged(run)
    }
    if (runs.length > 0) this.announce()
  }

  // Takes the run for one start; whoever loses the race (two clients, the timer) does nothing.
  private claim(run: Row): boolean {
    const claimed = this.db
      .prepare("UPDATE scheduled_runs SET status = 'starting', held_by = NULL, updated_at = ? WHERE id = ? AND status = 'waiting'")
      .run(this.now(), run.id).changes === 1
    if (claimed) {
      this.announce()
      this.limitChanged(run)
    }
    return claimed
  }

  private waiting(id: string): Row {
    const run = this.found(id)
    if (run.status !== 'waiting') throw new Rejection('schedule-settled', 'this run is no longer waiting')
    return run
  }

  private found(id: string): Row {
    const run = this.rows('WHERE id = ?', id)[0]
    if (!run) throw new Rejection('schedule-not-found', `no scheduled run ${id}`)
    return run
  }

  private conversation(id: string): Conversation | null {
    try {
      return this.deps.conversations.get(id)
    } catch {
      return null
    }
  }

  private settle(run: Pick<Row, 'id'>, values: Record<string, SQLInputValue>, announce = true): void {
    const before = this.found(run.id)
    // Disarm first so a restart cannot recreate a failed or cancelled automatic run.
    if (before.target.kind === 'task' && before.target.afterDependencies && typeof values.status === 'string' && !['waiting', 'starting'].includes(values.status)) {
      this.disableAutoRun(before.target.taskId)
    }
    const keys = Object.keys(values)
    this.db
      .prepare(`UPDATE scheduled_runs SET ${keys.map((key) => `${key} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((key) => values[key] ?? null), this.now(), run.id)
    if (announce) this.announce()
    const changed = this.found(run.id)
    if (changed.routineId) this.deps.routines.runChanged(publicRun(changed))
  }

  private announce(): void {
    this.deps.emit(this.list())
  }

  // The card for the limit a run answers, if it answers one, hears of the change.
  private limitChanged(run: Pick<ScheduledRun, 'target' | 'conversationId'>): void {
    const limit = limitOf(run.target)
    const conversationId = conversationOf(run)
    if (limit && conversationId) this.deps.limitChanged(conversationId, limit)
  }

  private rows(where: string, ...values: SQLInputValue[]): Row[] {
    return this.db.prepare(`${SELECT} ${where}`).all(...values).map(row)
  }

  private disableAutoRun(id: string): void {
    if (this.deps.tasks.get(id)?.autoRun) this.deps.tasks.disableAutoRun?.(id)
  }

  // The task flag and the queue recover one another if core stopped between their writes.
  private syncAutoRuns(): void {
    const open = this.rows(`WHERE ${OPEN}`)
    for (const run of open) {
      if (run.status !== 'waiting' || run.target.kind !== 'task' || !run.target.afterDependencies) continue
      const task = this.deps.tasks.get(run.target.taskId)
      if (!task?.autoRun || task.status !== 'pending' || task.dependsOn.length === 0) {
        this.cancelFor((other) => other.id === run.id, 'auto-run-cancelled')
      }
    }
    for (const task of this.deps.tasks.autoRuns?.() ?? []) {
      if (!task.autoRun || task.status !== 'pending' || task.dependsOn.length === 0 || !task.agent) continue
      if (open.some((run) => run.target.kind === 'task' && run.target.taskId === task.id)) continue
      this.insert({ kind: 'task', taskId: task.id, afterDependencies: true }, task.title, task.agent, null, this.lastPosition() + 1)
    }
  }

  private autoRunBlocked(run: Pick<ScheduledRun, 'target'>): boolean {
    const { target } = run
    if (target.kind !== 'task' || !target.afterDependencies) return false
    const task = this.deps.tasks.get(target.taskId)
    if (!task) return false
    if (task.dependsOn.some((id) => this.deps.tasks.get(id)?.status !== 'done')) return true
    const turn = task.conversationId ? this.conversation(task.conversationId)?.chat?.turn : null
    return turn === 'running'
  }
}

// Whose quota it is: the account chosen for a conversation, or the agent's active one.
const quotaKey = (agent: AgentKind, account: string | null) => account ? `${agent}|${account}` : agent

// Names the message a conversation run sends, so a start retried after a restart is not sent twice.
function scheduleRef(run: Pick<ScheduledRun, 'id'>): string {
  return `schedule:${run.id}`
}
