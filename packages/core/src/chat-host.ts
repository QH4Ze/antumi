import { stripAnsi } from './ansi-text'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { agentDescriptor, isPlanApproval, isUserQuestion, ANTUMI_REQUEST_PREFIX, BACKGROUND_ASSISTANT_PREFIX, CONTEXT_COMPACTED, isAntumiRequest, isQuietReply, type AgentKind, type ChatReference, type ChatImage, type ChatItem, type ChatModelRequest, type ChatOption, type ChatQueued, type ChatTurnActivity, type Conversation, type ConversationDoing, type ConversationRequest, type FileRewind, type PluginRemark } from '@antumi/protocol'
import type { AttachmentStore } from './attachment-store'
import { NO_FILES_TO_REWIND, QUESTION_REPLY_PREFIX, type ChatAnswer, type ChatDriver, type ChatImageFile, type ChatOutgoing, type ChatRecord, type ChatStageOptions, type HeldCall, type StageMessage } from './chat-driver'
import { ChatLog, type LoggedRecord } from './chat-log'
import { ChatStageSnapshot, summarize, type StageSummary } from './chat-stage-snapshot'
import { recentFrames, stderrExcerpt, type ChatStartSnapshot } from './chat-start-report'
import { canRestoreChatQueueEntry, chatDeliveryStatus } from './chat-delivery-status'
import { clip, turnReply, turnReplyItem, userSteered } from './chat-items'
import type { ToolVerdict } from './plugin-before-tool'
import { pluginDenial } from './plugin-tool-call'
import type { AntumiAsk, AntumiResolution } from './antumi-requests'
import { adapterOf } from './agents'
import type { AgentAdapter, TurnRequestContext } from './agents/agent-adapter'
import { canEnrichRequestOutput } from './turn-requests'
import type { SessionHost } from './daemon-client'
import { LineFramer } from './line-framer'
import { Rejection } from './rejection'
import type { UsageReport } from './usage-source'
import type { WireLog } from './wire-log'

const START_TIMEOUT_MS = 30_000
const STDERR_TAIL_CHARS = 8 * 1024
// What a failed start's report keeps from the start too: a traceback fills the tail on its own.
const STDERR_HEAD_CHARS = 4 * 1024
// Ended stages kept rebuilt in memory, most recently read last.
const HISTORY_CACHE = 20
const MESSAGE_INDEX_CACHE = 4096
const SILENCE_NOTICE_MS = 5 * 60_000
// A turn of an agent that reports its frames (ChatDriver.turnSignal) is stuck when none of its
// frames arrive for noticeMs: a live turn streams updates, while a stalled request sends none.
// A foreground tool may run quietly, so it gets longer, but not forever: one waiting for input
// never ends. sleptMs: how late a timer fires before it means the computer slept.
export const STUCK_TIMING = { noticeMs: 10 * 60_000, toolNoticeMs: 30 * 60_000, sleptMs: 60_000 }
// How a message sent into a turn for it alone (steerInto) is waited on. settleMs: how long a turn
// that took one is held as maybe not the last, once it ends: Claude says nothing of a message it
// read too late and runs it as a turn of its own right after. answerMs: how long an agent that
// answers each one (Codex, Pi) is given to; past it the message counts as lost. Tests shorten both.
export const STEER_TIMING = { settleMs: 3000, answerMs: 30_000 }

// ended: the stage is over in the store (its agent is gone), not merely not taken over yet.
// cutAt: what it showed from then on was taken back by an edit (ConversationStage.rewoundAt).
export type ChatStage = {
  conversationId: string
  stageId: string
  agent: AgentKind
  options: ChatStageOptions
  ended?: boolean
  cutAt?: number | null
  accountHome?: string
  route?: { providerId: string; baseUrl: string } | null
}

// Where a chat stage's news goes: to the clients watching it, and into the conversation's records.
export type ChatSink = {
  maySendQueued?: (sessionId: string) => boolean
  // Changed items after their messages have been persisted, for background work on finished rounds.
  settled?(stage: ChatStage, items: ChatItem[]): void
  turnFailed?(stage: ChatStage, turn: Extract<ChatItem, { kind: 'turn' }>): void
  items(conversationId: string, items: ChatItem[]): void
  delta(conversationId: string, stageId: string, itemId: string, append: string): void
  messages(stage: ChatStage, messages: StageMessage[]): void
  // The provider session (Claude session, Codex thread) the stage turned out to run.
  provider(stage: ChatStage, providerSessionId: string): void
  activity(conversationId: string): void
  // The agent compacted its context just now; not told of one the stage's log already held.
  compacted?(stage: ChatStage): void
  // Whether nobody waits on the answer of this turn, so that it may have nothing to say
  // (isQuietReply): asks, where a question is left for the user, which they are told of all the same.
  unanswered?(stage: ChatStage, turnId: string): { asks: boolean } | null
  // How far the stage's output has been read, for picking up after a restart.
  offset(stageId: string, end: number): void
  // The agent's account limits, as it reported them while running.
  usage(stage: ChatStage, report: UsageReport): void
  // A watched prompt with no event for a while asks the owner to tear the process down in stages.
  turnStalled?(conversationId: string, sessionId: string): void
  // The owner may undo prompt-scoped state if the write fails.
  prompt?(stage: ChatStage, ref: string): void | (() => void)
  sessionLost?(stage: ChatStage, sessionId: string): void
  // Whether a request of an ended stage is a question left for the user (ask_user) and still open:
  // core holds those, so the agent's end does not close them.
  leftOpen?(conversationId: string, requestId: string): boolean
  // An exit handleExit held back is over: the stage has ended, with all its agent printed in it.
  deferredExit?(sessionId: string, exitCode: number | null): void
  // What plugins say of a call the agent holds; null at once where none is asked.
  held?(stage: ChatStage, call: HeldCall): Promise<ToolVerdict> | null
}

// A turn of an agent whose turns stall (AgentAdapter.turns.firstFrameTimeoutMs), traced to the
// wire log as it goes.
type TurnWatch = {
  ref: string
  promptSentAt: number
  firstFrameAt: number | null
  lastFrameAt: number | null
  // The user was told the agent has not answered yet (AgentAdapter.turns.firstFrameNoticeMs).
  noticed: boolean
  stalled: boolean
  timer: ReturnType<typeof setTimeout> | null
}

type StuckWatch = {
  ref: string
  // When the turn last sent a frame (or when watching began, for a turn that sent none yet).
  lastDataAt: number
  noticed: boolean
  timer: ReturnType<typeof setTimeout> | null
}

type Live = ChatStage & {
  sessionId: string
  driver: ChatDriver
  log: ChatLog
  framer: LineFramer
  // Until the daemon's buffer has been read, live output waits here.
  attached: boolean
  // Whether output may have gone by unseen since the last read, with the connection to the daemon.
  behind: boolean
  catchingUp: Promise<void> | null
  queued: Array<{ offset: number; data: string }>
  exitedEarly: { code: number | null } | null
  stderr: string
  stderrHead: string
  // All the stderr seen since the process started; null for one core attached to partway.
  stderrTotal: number | null
  activity: ChatTurnActivity
  interruptTurnKey: string | null
  turnStartedAt: number | null
  lastTurn: NonNullable<Conversation['lastTurn']> | null
  settledTurns: Set<string>
  // The compactions already told of (ChatSink.compacted).
  compactions: Set<string>
  suggestion: string | null
  // The open requests while the turn awaits them, by id, as last told to the sink.
  requests: string
  // What the running turn is doing, as last told to the sink.
  doing: string
  // Whether it ran only on background work, its turn over, as last told to the sink.
  betweenTurns: boolean
  // Whether a waiting plan can be answered right now, as last told to the sink.
  planActionable: boolean | undefined
  provider: string | null
  started: { resolve(): void; reject(error: Error): void } | null
  // When anything last went either way, or the user last changed something.
  lastActive: number
  // A process this stage just started: the stderr it wrote before core attached goes to the wire log too.
  freshStderr: boolean
  requestExpiry?: { at: number; timer: ReturnType<typeof setTimeout> }
  watch: TurnWatch | null
  silentSince: number | null
  silence: { ref: string; timer: ReturnType<typeof setTimeout>; noticed: boolean; since: number } | null
  stuckSince: number | null
  stuck: StuckWatch | null
  pendingReceipts: Set<string>
  // Messages sent into a turn for it alone that the agent has neither taken nor refused yet, by
  // ref, with when each went.
  steers: Map<string, number>
  // The turn under way took one; until, once it has ended, it is held as maybe not the last.
  steered: boolean
  steerSettleUntil: number
  // Whether such a message was still unsettled, as last told to the sink.
  steering: boolean
  // Held calls plugins are being asked about, by request id, and what they noted on those they let
  // through, by tool item: the approval one may still raise shows it, and asks them nothing again.
  asking: Set<string>
  noted: Map<string, PluginRemark[]>
  // Serializes async Adapter.turnRequests enrichment calls on this stage.
  turnMetricsQueue: Promise<void>
}

// Where the raw traffic goes, for the user to debug with; it records nothing while switched off.
export type WireTap = Pick<WireLog, 'record'>

export function createDriver(stage: ChatStage): ChatDriver {
  return adapterOf(stage.agent).createDriver(stage.stageId, stage.options)
}

const ignore = () => {}

type OpenRequest = Extract<ChatItem, { kind: 'approval' | 'question' }>
type Approval = Extract<ChatItem, { kind: 'approval' }>

function betweenTurns(driver: ChatDriver): boolean {
  return driver.betweenTurns?.() ?? false
}

// Whether a turn is under way or waits on the user: not idle, and not just background work.
function inTurn(driver: ChatDriver): boolean {
  return driver.activity() !== 'idle' && !betweenTurns(driver)
}

function openRequests(driver: ChatDriver): OpenRequest[] {
  return driver.items.list().filter((item): item is OpenRequest => (item.kind === 'approval' || item.kind === 'question') && item.resolution === null)
}

// The call a running turn is on, its latest first; else what the agent says it is doing, else the
// step it marked in progress for this turn.
function doingOf(driver: ChatDriver): ConversationDoing | null {
  const items = driver.items.list()
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item?.kind === 'tool' && item.status === 'running') return { tool: item.name, title: clip(item.title, 200) }
  }
  const state = items.find((item) => item.kind === 'state')
  if (state?.kind === 'state' && state.activity) return { tool: null, title: clip(state.activity, 200) }
  const ref = driver.activeTurnRef?.()
  const todos = ref ? driver.items.get(`todos:${ref}`) : undefined
  if (todos?.kind === 'todos') {
    const step = todos.todos.find((todo) => todo.status === 'in_progress')
    const title = step ? (step.activeForm?.trim() || step.content.trim()) : ''
    if (title) return { tool: null, title: clip(title, 200) }
  }
  return null
}

const isCompaction = (item: ChatItem) => item.kind === 'notice' && item.text === CONTEXT_COMPACTED

function asksOf(driver: ChatDriver): OpenRequest[] {
  return driver.asking?.() ?? []
}

function requestsChanged(before: readonly ChatModelRequest[], after: readonly ChatModelRequest[]): boolean {
  if (before.length !== after.length) return true
  return before.some((req, index) => {
    const next = after[index]
    return !next
      || req.startedAt !== next.startedAt
      || req.firstTextAt !== next.firstTextAt
      || req.streamEndedAt !== next.streamEndedAt
      || req.outputTokens !== next.outputTokens
      || req.reportedOutputTokens !== next.reportedOutputTokens
      || req.generationMs !== next.generationMs
      || req.tpsUnavailable !== next.tpsUnavailable
  })
}

// Drives the chat-mode agents core has running: feeds each one's output to its driver, sends what
// the driver or the user asks for, and keeps the stage's log.
export class ChatHost {
  private readonly lives = new Map<string, Live>()
  // An ended stage's replay, and the one up to its edit (cutAt) when it has one.
  private readonly history = new Map<string, { driver: ChatDriver; cut?: { at: number; driver: ChatDriver } }>()
  private readonly messageIds = new Map<string, Set<string>>()
  // Ended stages read from their snapshots, which need no driver.
  private readonly summaries = new Map<string, StageSummary>()
  // What a stage looked like when its start failed, by the rejection that said so.
  private readonly startFailures = new WeakMap<Error, ChatStartSnapshot>()

  constructor(
    private readonly daemon: SessionHost,
    private readonly sessionsRoot: string,
    // Where a message's images are read from; the caller has checked they are there.
    private readonly attachments: Pick<AttachmentStore, 'fileOf'>,
    private readonly sink: ChatSink,
    private readonly now: () => number = Date.now,
    private readonly wire: WireTap | null = null,
    // The user's startup timeout for an agent in milliseconds; unset keeps its adapter's default.
    private readonly startTimeoutOverride: (agent: AgentKind) => number | undefined = () => undefined
  ) {}

  owns(sessionId: string): boolean {
    return this.lives.has(sessionId)
  }

  // Connected to the daemon again. The stages stay in use meanwhile: newer output shows a hole by
  // itself (handleData), and only an exit has to be told to look for one.
  reconnected(): void {
    for (const live of this.lives.values()) live.behind = true
  }

  // Ends a stage whose process the daemon no longer knows: there is nothing left to read.
  endMissing(sessionId: string): void {
    const live = this.lives.get(sessionId)
    if (live) this.end(live, live.exitedEarly?.code ?? null)
  }

  // Takes over the process a chat stage runs: its log is replayed first, then whatever the daemon
  // holds past it, while output arriving meanwhile waits so nothing is read twice or out of order.
  // With waitForStart it resolves once the agent can take a message.
  async open(stage: ChatStage, sessionId: string, consumed: number, waitForStart: boolean): Promise<void> {
    const open = this.lives.get(sessionId)
    if (open) return this.catchUp(open)
    for (const previous of this.lives.values()) {
      if (previous.conversationId !== stage.conversationId) continue
      try {
        const snapshot = await this.daemon.request('attach', { sessionId: previous.sessionId })
        if (!snapshot.exited) throw new Rejection('chat-process-running', '这个会话仍有 Agent 在运行')
        await this.catchUp(previous)
      } catch (error) {
        if (!(error instanceof Rejection && error.reason === 'session-not-found')) throw error
        this.loseSession(previous)
      }
    }
    const log = ChatLog.of(this.sessionsRoot, stage.conversationId, stage.stageId)
    const driver = createDriver(stage)
    let end = consumed
    let lastActive: number | undefined
    const pendingReceipts = new Set<string>()
    const steers = new Map<string, number>()
    for (const record of log.records()) {
      driver.apply(record)
      lastActive = record.at
      if (record.dir === 'in' && record.end !== undefined) end = Math.max(end, record.end)
      if (record.dir === 'out' && record.ref) {
        pendingReceipts.add(record.ref)
        if (record.strict) steers.set(record.ref, record.at)
      } else if (record.dir === 'receipt' || record.dir === 'undelivered') pendingReceipts.delete(record.ref)
    }
    driver.replayed?.()
    driver.takeTurnRequests?.()
    const live: Live = {
      ...stage,
      sessionId,
      driver,
      log,
      framer: new LineFramer(end),
      attached: false,
      behind: false,
      catchingUp: null,
      queued: [],
      exitedEarly: null,
      stderr: '',
      stderrHead: '',
      stderrTotal: null,
      activity: driver.activity(),
      interruptTurnKey: null,
      turnStartedAt: null,
      lastTurn: null,
      settledTurns: new Set(driver.items.list().filter((item) => item.kind === 'turn').map((item) => item.id)),
      compactions: new Set(driver.items.list().filter(isCompaction).map((item) => item.id)),
      suggestion: driver.suggestion?.() ?? null,
      requests: '',
      doing: '',
      betweenTurns: false,
      planActionable: undefined,
      provider: null,
      started: null,
      lastActive: lastActive ?? this.now(),
      freshStderr: lastActive === undefined,
      watch: null,
      silentSince: null,
      silence: null,
      stuckSince: null,
      stuck: null,
      pendingReceipts,
      steers,
      steered: false,
      steerSettleUntil: 0,
      steering: false,
      asking: new Set(),
      noted: new Map(),
      turnMetricsQueue: Promise.resolve()
    }
    this.lives.set(sessionId, live)
    this.invalidateHistory(stage.stageId)
    const started = waitForStart
      ? new Promise<void>((resolve, reject) => { live.started = { resolve, reject } })
      : null
    try {
      await this.catchUp(live)
    } catch (error) {
      this.lives.delete(sessionId)
      live.started = null
      throw error
    }
    // The chat appeared: a client that listed the conversation before now holds it without one,
    // and flush() tells only of a change from what the log replayed.
    this.sink.activity(stage.conversationId)
    if (started) await this.withinStartTimeout(live, started, this.startTimeoutOverride(stage.agent) ?? adapterOf(stage.agent).startTimeoutMs ?? START_TIMEOUT_MS)
  }

  // Drops a stage that never got going without logging its end.
  forget(sessionId: string, stageId: string): void {
    const live = this.lives.get(sessionId)
    if (live) {
      this.clearSilence(live)
      this.clearStuck(live)
      this.clearWatchTimer(live)
      if (live.requestExpiry) clearTimeout(live.requestExpiry.timer)
    }
    this.lives.delete(sessionId)
    this.invalidateHistory(stageId)
  }

  invalidateHistory(stageId: string): void {
    this.history.delete(stageId)
    this.summaries.delete(stageId)
    this.messageIds.delete(stageId)
  }

  // Negative lookup only. A hit still needs the driver's delivery and rewind checks.
  mayHaveMessage(stageId: string, ref: string): boolean {
    return this.messageIds.get(stageId)?.has(`u:${ref}`) ?? true
  }

  // Reads what the daemon holds past what the stage has seen: on open, and again after the
  // connection to the daemon dropped and output went by unseen. Asked for twice, it reads once.
  private catchUp(live: Live): Promise<void> {
    live.catchingUp ??= this.readMissed(live).finally(() => { live.catchingUp = null })
    return live.catchingUp
  }

  private async readMissed(live: Live): Promise<void> {
    live.attached = false
    const snapshot = await this.daemon.request('attach', { sessionId: live.sessionId })
    live.stderr = (snapshot.stderr ?? '').slice(-STDERR_TAIL_CHARS)
    if (live.freshStderr) {
      live.stderrHead = (snapshot.stderr ?? '').slice(0, STDERR_HEAD_CHARS)
      live.stderrTotal = snapshot.stderr?.length ?? 0
    }
    if (live.freshStderr && snapshot.stderr) this.tap(live, [{ dir: 'stderr', text: snapshot.stderr }])
    live.freshStderr = false
    this.feed(live, snapshot.bufferStart, snapshot.buffer)
    live.queued.sort((a, b) => a.offset - b.offset).forEach((event) => this.feed(live, event.offset, event.data))
    live.queued = []
    live.attached = true
    live.behind = false
    if (!snapshot.exited && !live.exitedEarly) this.pump(live)
    this.flush(live)
    // The exit told of comes first: a stop the user asked for has its code masked there.
    const told = live.exitedEarly
    const exited = told ?? (snapshot.exited ? { code: snapshot.exitCode } : null)
    if (exited) this.end(live, exited.code)
    if (told) this.sink.deferredExit?.(live.sessionId, told.code)
  }

  handleData(sessionId: string, offset: number, data: string): boolean {
    const live = this.lives.get(sessionId)
    if (!live) return false
    if (!live.attached) {
      live.queued.push({ offset, data })
      return true
    }
    // The daemon dropped a connection that fell behind and its agent went on: read what it still
    // holds first, as reading past the hole would leave that out for good.
    if (live.framer.missing(offset)) {
      live.attached = false
      live.queued.push({ offset, data })
      // Failing, the connection is gone again, and the next one reads it (reconcile).
      void this.catchUp(live).catch((error: unknown) => console.error('[antumi-core] reading missed output failed', error))
      return true
    }
    // Nothing is missing before it, so nothing went by unseen.
    live.behind = false
    this.feed(live, offset, data)
    this.pump(live)
    this.flush(live)
    return true
  }

  handleStderr(sessionId: string, data: string): void {
    const live = this.lives.get(sessionId)
    if (!live) return
    live.stderr = (live.stderr + data).slice(-STDERR_TAIL_CHARS)
    if (live.attached && live.stderrTotal !== null) {
      if (live.stderrTotal < STDERR_HEAD_CHARS) live.stderrHead += data.slice(0, STDERR_HEAD_CHARS - live.stderrTotal)
      live.stderrTotal += data.length
    }
    // Until attached, the snapshot on its way holds this too.
    if (live.attached) this.tap(live, [{ dir: 'stderr', text: data }])
  }

  // False where what the agent printed is still to be read: the stage ends, and deferredExit tells
  // of it, once it is. Ending lets go of the daemon's buffer, the only copy of that output.
  handleExit(sessionId: string, exitCode: number | null): boolean {
    const live = this.lives.get(sessionId)
    if (!live) return true
    if (live.attached && !live.behind) {
      this.end(live, exitCode)
      return true
    }
    live.exitedEarly = { code: exitCode }
    void this.catchUp(live).catch((error: unknown) => {
      // The connection went again: the next one finds the process exited (reconcile).
      if (error instanceof Rejection && error.reason === 'daemon-unavailable') return
      console.error('[antumi-core] reading the last output failed', error)
      this.endMissing(sessionId)
      this.sink.deferredExit?.(sessionId, exitCode)
    }).catch((error: unknown) => console.error('[antumi-core] ending a stage failed', error))
    return false
  }

  activity(conversationId: string): ChatTurnActivity | null {
    return this.liveOf(conversationId)?.driver.activity() ?? null
  }

  supportsImageInput(conversationId: string): boolean {
    return this.liveOf(conversationId)?.driver.supportsImageInput?.() ?? true
  }

  lastTurn(conversationId: string): Conversation['lastTurn'] {
    return this.liveOf(conversationId)?.lastTurn ?? null
  }
  turnReply(conversationId: string, turn: { stageId: string; id: string }): string {
    const live = this.liveOf(conversationId)
    return live?.stageId === turn.stageId ? turnReply(live.driver.items.list(), turn) : ''
  }
  // Whether that reply only said there is nothing to say, where it may (ChatSink.unanswered).
  turnQuiet(conversationId: string, turn: { stageId: string; id: string }): boolean {
    const live = this.liveOf(conversationId)
    return live?.stageId === turn.stageId && turnReplyItem(live.driver.items.list(), turn)?.quiet === true
  }

  activeTurnRef(conversationId: string): string | null {
    return this.liveOf(conversationId)?.driver.activeTurnRef?.() ?? null
  }

  interruptTurnKey(conversationId: string): string | null {
    return this.liveOf(conversationId)?.interruptTurnKey ?? null
  }

  turnStartedAt(conversationId: string): number | null {
    return this.liveOf(conversationId)?.turnStartedAt ?? null
  }

  // Publish only the existing silence warning, never a timeout inferred from turn length.
  silentSince(conversationId: string): number | null {
    return this.liveOf(conversationId)?.silentSince ?? null
  }

  // When the running turn last sent a frame, once it has gone without one long enough to look stuck.
  stuckSince(conversationId: string): number | null {
    return this.liveOf(conversationId)?.stuckSince ?? null
  }

  doing(conversationId: string): ConversationDoing | null {
    const live = this.liveOf(conversationId)
    return live?.driver.activity() === 'running' ? doingOf(live.driver) : null
  }

  suggestion(conversationId: string): string | null {
    return this.liveOf(conversationId)?.driver.suggestion?.() ?? null
  }

  // Whether a driver-managed waiting plan (Codex, Pi, omp) can be acted on right now.
  // Returns undefined when the driver does not manage cross-turn waiting plans or none is open.
  planActionable(conversationId: string): boolean | undefined {
    const live = this.liveOf(conversationId)
    return live ? this.livePlanActionable(live) : undefined
  }

  private livePlanActionable(live: Live): boolean | undefined {
    if (!live.driver.waitingPlans) return undefined
    if (!openRequests(live.driver).some(isPlanApproval)) return undefined
    return live.driver.waitingPlans().length > 0
  }

  // The oldest request the turn waits on, and how many it does; with none, the oldest question
  // the agent asked in passing.
  request(conversationId: string): ConversationRequest | null {
    const live = this.liveOf(conversationId)
    if (!live) return null
    const blocking = live.driver.activity() === 'awaiting' ? openRequests(live.driver).filter((item) => !(item.kind === 'question' && item.async)) : []
    const open = blocking.length ? blocking : asksOf(live.driver)
    // A waiting plan from an earlier turn cannot be answered while another turn is still open.
    const actionable = this.livePlanActionable(live) === false ? open.filter((item) => !isPlanApproval(item)) : open
    const first = actionable.find((item) => !isPlanApproval(item)) ?? actionable[0]
    if (!first) return null
    return first.kind === 'approval'
      ? { requestId: first.requestId, kind: 'approval', tool: first.tool, title: first.title, decisions: first.decisions, open: actionable.length }
      : { requestId: first.requestId, kind: 'question', tool: null, title: first.questions[0]?.question ?? '', decisions: [], open: actionable.length, ...(first.async ? { async: true } : {}) }
  }

  // For every running stage of the agent at once: the setting is the agent's, not one conversation's.
  pauseSuggestions(agent: AgentKind, paused: boolean): void {
    for (const live of this.lives.values()) {
      if (!live.attached || live.agent !== agent) continue
      const frames = live.driver.pauseSuggestions?.(paused) ?? []
      frames.forEach((frame) => void this.write(live, frame).catch(ignore))
      this.flush(live)
    }
  }

  // Whether the running stage holds nothing the user would lose if its agent went: no turn, no
  // request waiting on the user, no message queued or held.
  idle(conversationId: string): boolean {
    const live = this.liveOf(conversationId)
    return live !== undefined && this.isIdle(live)
  }

  // Idle but for held messages, which the next stage takes over (restoreQueue): stopping it loses nothing.
  restartable(conversationId: string): boolean {
    const live = this.liveOf(conversationId)
    return live !== undefined && this.settled(live) && this.queued(live).every((entry) => entry.held)
  }

  // Whether the agent's turn is over and nothing waits on the user, though a command or subagent it
  // left running in the background may go on. An agent that does not name its turn keeps nothing
  // running between turns, so for it this is idle.
  turnOver(conversationId: string): boolean {
    const live = this.liveOf(conversationId)
    if (!live?.attached || !live.driver.ready() || this.queued(live).length > 0) return false
    const activity = live.driver.activity()
    return activity === 'idle' || (activity === 'running' && live.driver.activeTurnRef?.() === null)
  }

  betweenTurns(conversationId: string): boolean {
    const live = this.liveOf(conversationId)
    return live !== undefined && betweenTurns(live.driver)
  }

  // The watched turn the agent has not answered with a single event yet, by its ref.
  silentTurn(conversationId: string): string | null {
    const watch = this.liveOf(conversationId)?.watch
    return watch && !watch.stalled && watch.firstFrameAt === null ? watch.ref : null
  }

  // Idle since before `before`, with no question asked in passing still waiting for an answer.
  idleSince(before: number): string[] {
    return [...this.lives.values()]
      .filter((live) => live.lastActive < before && this.isIdle(live) && asksOf(live.driver).length === 0)
      .map((live) => live.conversationId)
  }

  // Conversations whose agent sits idle with nothing asked of the user, even where it says it is
  // idle, the one idle longest first.
  idleOldestFirst(): string[] {
    return [...this.lives.values()].filter((live) => this.isIdle(live) && openRequests(live.driver).every((item) => isUserQuestion(item.requestId)))
      .sort((a, b) => a.lastActive - b.lastActive).map((live) => live.conversationId)
  }

  private isIdle(live: Live): boolean {
    return this.settled(live) && this.queued(live).length === 0
  }

  private settled(live: Live): boolean {
    return live.attached && live.driver.ready() && live.driver.activity() === 'idle'
  }

  // A running stage's items, or an ended one's rebuilt from its log, or from its snapshot when
  // nothing has replayed it yet. A cut stage needs the two-replay state merge below.
  items(stage: ChatStage): ChatItem[] {
    if (stage.ended && stage.cutAt == null) {
      const summary = this.summaryOf(stage)
      if (summary) return this.settledItems(stage, summary.items)
    }
    const all = this.driverOf(stage).items.list()
    const { cutAt } = stage
    // The cut decides what was said; the state (queue, model, mode) stays as the stage last reported it.
    const states = new Map(all.flatMap((item) => item.kind === 'state' ? [[item.id, item] as const] : []))
    const items = cutAt == null ? all : this.driverOf(stage, cutAt).items.list().map((item) => states.get(item.id) ?? item)
    return stage.ended ? this.settledItems(stage, items) : items
  }

  private settledItems(stage: ChatStage, items: ChatItem[]): ChatItem[] {
    return settledItems(items, (requestId) => isUserQuestion(requestId) && (this.sink.leftOpen?.(stage.conversationId, requestId) ?? false))
  }

  // If core and daemon died together there may be no exit record. Replaying the agent's
  // protocol still knows about an open turn, including one it started without a user message.
  endedWithUnfinishedTurn(stage: ChatStage): boolean {
    if (!stage.ended) return false
    return (this.summaryOf(stage) ?? summarize(this.driverOf(stage))).unfinishedTurn
  }

  // An ended stage as its snapshot keeps it, while no replay of it is in memory. A stage without a
  // valid snapshot (one from before snapshots, or another build's) is replayed once and written.
  private summaryOf(stage: ChatStage): StageSummary | null {
    if (!stage.ended || this.history.has(stage.stageId) || [...this.lives.values()].some((each) => each.stageId === stage.stageId)) return null
    const kept = this.summaries.get(stage.stageId)
    if (kept) {
      this.keepSummary(stage.stageId, kept)
      return kept
    }
    const snapshot = ChatStageSnapshot.of(this.sessionsRoot, stage.conversationId, stage.stageId)
    if (!snapshot) return null
    const log = ChatLog.of(this.sessionsRoot, stage.conversationId, stage.stageId).file
    const read = snapshot.read(log)
    if (read) {
      this.keepSummary(stage.stageId, read)
      this.indexMessages(stage.stageId, read.messageIds)
      return read
    }
    const summary = summarize(this.driverOf(stage))
    // A log that could not be read replays to nothing; kept, that would outlast the error.
    if (summary.items.length) snapshot.write(log, summary)
    return summary
  }

  private keepSummary(stageId: string, summary: StageSummary): void {
    this.summaries.delete(stageId)
    this.summaries.set(stageId, summary)
    for (const oldest of this.summaries.keys()) {
      if (this.summaries.size <= HISTORY_CACHE) break
      this.summaries.delete(oldest)
    }
  }

  submitted(stage: ChatStage, ref: string): boolean {
    return this.deliveryReceipt(stage, ref) === 'submitted'
  }

  deliveryReceipt(stage: ChatStage, ref: string): ReturnType<typeof chatDeliveryStatus> {
    return this.driverOf(stage).items.delivery(ref) ?? null
  }

  // Items keep their first timestamp even when later frames append to them. Replay only the
  // records before the edit for display, leaving delivery checks on the full log.
  private driverOf(stage: ChatStage, cutAt: number | null = null): ChatDriver {
    const live = [...this.lives.values()].find((each) => each.stageId === stage.stageId)
    if (live && cutAt === null) return live.driver
    const cached = live ? undefined : this.history.get(stage.stageId)
    const cachedCut = cutAt === null ? undefined : cached?.cut?.at === cutAt ? cached.cut : undefined
    if (cached && (cutAt === null || cachedCut)) {
      this.remember(stage.stageId, cached.driver, cached.cut)
      return cachedCut?.driver ?? cached.driver
    }
    const driver = live?.driver ?? cached?.driver ?? createDriver(stage)
    const cut = cutAt === null ? undefined : { at: cutAt, driver: createDriver(stage) }
    for (const record of ChatLog.of(this.sessionsRoot, stage.conversationId, stage.stageId).records()) {
      if (!live && !cached) driver.apply(record)
      if (cut && record.at < cut.at) cut.driver.apply(record)
    }
    if (live) return cut?.driver ?? live.driver
    this.remember(stage.stageId, driver, cut ?? cached?.cut)
    return cut?.driver ?? driver
  }

  queueEditRecorded(stage: ChatStage, ref: string): boolean {
    return ChatLog.of(this.sessionsRoot, stage.conversationId, stage.stageId).deliveryRecords().some((record) => record.dir === 'queue' && record.ref === ref && record.edit)
  }

  undelivered(stage: ChatStage, ref: string): boolean {
    return chatDeliveryStatus(ChatLog.of(this.sessionsRoot, stage.conversationId, stage.stageId).deliveryRecords(), ref) === 'undelivered'
  }

  assertDelivery(stage: ChatStage, ref: string): void {
    const items = this.driverOf(stage).items
    // Written and not yet confirmed (a steer whose answer is still to come, a write cut short):
    // sending it again could run it twice, so the user decides.
    if (items.delivery(ref) === 'uncertain' && (!items.get(`u:${ref}`) || items.get(`send-failed:${ref}`))) {
      throw new Rejection('delivery-uncertain', '消息的提交结果尚未确认。请先检查本轮输出；确认需要再次执行时，请重新发送。')
    }
  }

  restoreQueue(conversationId: string, previous: ChatStage): void {
    const source = ChatLog.of(this.sessionsRoot, previous.conversationId, previous.stageId)
    const records = source.deliveryRecords()
    // A stage that lost its session, or whose agent crashed, leaves its queue unsent; held, it waits for the user.
    if (!records.some((record) => record.dir === 'note' && record.id?.startsWith('send-failed:') || record.dir === 'exit' && record.code !== 0)) return
    const live = this.running(conversationId)
    const state = this.items(previous).find((item) => item.kind === 'state')
    for (const entry of state?.queue ?? []) {
      if (!canRestoreChatQueueEntry(records, entry.ref)) continue
      this.record(live, { dir: 'queue', at: this.now(), ...entry, held: true })
      source.append([{ dir: 'queue', at: this.now(), ref: entry.ref, text: null }])
    }
    this.invalidateHistory(previous.stageId)
    this.flush(live)
  }

  // While a turn runs: with steer, the message goes into it (an agent that takes none rejects);
  // with queue, it waits its turn behind any already waiting. Idle, it starts a turn either way.
  // A caller that names the message's ref sends it at most once per stage: again, it is a no-op.
  async send(conversationId: string, text: string, images: readonly ChatImage[] = [], queue = false, steer = false, ref: string = randomUUID(), references?: ChatReference[], deliveryAttempt?: string, literalSlashPrompt?: boolean): Promise<void> {
    const live = this.running(conversationId)
    this.assertDelivery(live, ref)
    if (live.driver.items.delivery(ref) === 'submitted') return
    if (live.driver.items.get(`u:${ref}`)) return
    if (this.queued(live).some((entry) => entry.ref === ref)) return
    const busy = inTurn(live.driver)
    if (busy && queue && !steer) {
      this.enqueue(live, text, images, ref, references, deliveryAttempt, literalSlashPrompt)
      return
    }
    const files = this.files(images)
    const outgoing = busy && steer ? live.driver.steer(text, files, references, literalSlashPrompt)
      : live.driver.send(text, files, references, literalSlashPrompt)
    const sent = this.dispatch(live, outgoing, ref, images, references, false, deliveryAttempt, literalSlashPrompt)
    this.flush(live)
    await sent
  }

  // A message for the turn now running and for nothing else, as a conversation another one manages
  // takes the user's (a delegation's member, a squad's): what ends that turn is read as the work's
  // result, so the message must not start a turn of its own. With no turn under way, or an agent
  // that takes none into it, it is refused; it never waits in the queue. Checked and written in one
  // go, so the turn cannot end in between.
  async steerInto(conversationId: string, text: string, images: readonly ChatImage[] = [], ref: string = randomUUID(), references?: ChatReference[], deliveryAttempt?: string, literalSlashPrompt?: boolean): Promise<void> {
    const live = this.running(conversationId)
    const { label, capabilities } = agentDescriptor(live.agent)
    if (!capabilities.managedSteer) throw new Rejection('chat-no-steer', `${label} 不能在这类会话里接收插话`)
    this.assertDelivery(live, ref)
    if (live.driver.items.delivery(ref) === 'submitted' || live.driver.items.get(`u:${ref}`)) return
    const files = this.files(images)
    if (!inTurn(live.driver) || !live.driver.canSteer()) throw new Rejection('chat-no-steer', '这一轮已经结束或现在不能插话，消息没有发送')
    const sent = this.dispatch(live, live.driver.steer(text, files, references, literalSlashPrompt), ref, images, references, true, deliveryAttempt, literalSlashPrompt)
    this.flush(live)
    await sent
    // A successful pipe write can precede a refusal. The sender still holds the images.
    if (images.length) await this.waitForSteer(live, ref)
  }

  private async waitForSteer(live: Live, ref: string): Promise<void> {
    const until = Date.now() + STEER_TIMING.answerMs
    const { items } = live.driver
    while (true) {
      const refused = items.get(`steer-refused:${ref}`)
      if (refused?.kind === 'notice') throw new Rejection('chat-no-steer', refused.text)
      if (items.get(`u:${ref}`)) return
      if (this.lives.get(live.sessionId) !== live || Date.now() >= until) throw new Rejection('delivery-uncertain')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  // Whether a message sent into a turn for it alone may still change which turn is the last: the
  // agent has not said whether it took it, or the turn it went into has only just ended. Whoever
  // reads the turn's end as the work's end waits while this holds; the sink hears of activity when
  // it stops holding.
  steerUnsettled(conversationId: string): boolean {
    const live = this.liveOf(conversationId)
    return live !== undefined && this.steerState(live)
  }

  private steerState(live: Live): boolean {
    const now = this.now()
    for (const [ref, at] of live.steers) {
      if (live.driver.items.get(`u:${ref}`)) { live.steers.delete(ref); live.steered = true }
      // Refused by the agent, never written, or never answered.
      else if (live.driver.items.get(`steer-refused:${ref}`) || live.driver.items.get(`send-failed:${ref}`) || now - at >= STEER_TIMING.answerMs) live.steers.delete(ref)
    }
    if (live.steered && !inTurn(live.driver)) {
      live.steered = false
      live.steerSettleUntil = now + STEER_TIMING.settleMs
      this.flushAfter(live, STEER_TIMING.settleMs)
    }
    return live.steers.size > 0 || now < live.steerSettleUntil
  }

  private flushAfter(live: Live, ms: number): void {
    const timer = setTimeout(() => { if (this.lives.get(live.sessionId) === live) this.flush(live) }, ms + 5)
    timer.unref()
  }

  moveQueued(conversationId: string, ref: string, direction: 'up' | 'down'): void {
    const live = this.running(conversationId)
    if (!this.queued(live).some((entry) => entry.ref === ref)) throw new Rejection('chat-nothing-queued', 'no message is waiting')
    this.record(live, { dir: 'queue', at: this.now(), text: null, ref, move: direction })
    this.flush(live)
  }

  queuedMessages(conversationId: string): ChatQueued[] {
    const live = this.liveOf(conversationId)
    return live ? this.queued(live) : []
  }

  // What still waits in a stage, an ended one too.
  waitingIn(stage: ChatStage): ChatQueued[] {
    const state = this.items(stage).find((item) => item.kind === 'state')
    return state?.kind === 'state' ? state.queue : []
  }

  // Drops the waiting message with this ref, or all of them. left: the ended stage whose waiting
  // messages no agent has taken over, dropped in its log, where the next start looks for them
  // (restoreQueue); with one starting, both are told, as either may hold it by now.
  cancelQueued(conversationId: string, ref?: string, requireQueued = false, left: ChatStage | null = null): void {
    if (left) {
      if (this.waitingIn(left).some((entry) => ref === undefined || entry.ref === ref)) {
        this.amend(left, { dir: 'queue', at: this.now(), text: null, ...(ref ? { ref } : {}) }, 'state')
      }
      if (!this.liveOf(conversationId)?.attached) return
    }
    const live = this.running(conversationId)
    if (requireQueued) {
      const records = live.log.deliveryRecords()
      if (ref && records.some((record) => record.dir === 'queue' && record.ref === ref && record.edit)) return
      const waiting = ref && this.queued(live).some((entry) => entry.ref === ref)
      const delivery = ref ? chatDeliveryStatus(records, ref) : null
      if (!waiting || (delivery !== null && delivery !== 'undelivered')) {
        throw new Rejection('chat-nothing-queued', 'the message is no longer waiting in the queue')
      }
    }
    this.record(live, { dir: 'queue', at: this.now(), text: null, ...(ref ? { ref } : {}), ...(requireQueued ? { edit: true } : {}) })
    this.flush(live)
  }

  // Lets a message a failed turn held go out when the agent is idle: the one with this ref, or the
  // first. With now, it leaves the queue and goes at once, into the running turn if there is one.
  async sendQueued(conversationId: string, ref?: string, now = false): Promise<void> {
    const live = this.running(conversationId)
    if (this.sink.maySendQueued?.(live.sessionId) === false) throw new Rejection('chat-busy', '智能体正在停止，请稍后再发送')
    const queue = this.queued(live)
    const entry = queue.find((each) => ref === undefined || each.ref === ref)
    if (!entry) throw new Rejection('chat-nothing-queued', 'no message is waiting')
    this.assertDelivery(live, entry.ref)
    if (now) {
      if (live.driver.items.get(`u:${entry.ref}`)) {
        this.record(live, { dir: 'queue', at: this.now(), text: null, ref: entry.ref })
        this.flush(live)
        return
      }
      if (live.driver.activity() !== 'idle' && !live.driver.canSteer()) throw new Rejection('chat-no-steer', 'the agent takes no message into a running turn')
      this.record(live, { dir: 'queue', at: this.now(), text: null, ref: entry.ref })
      try {
        const files = this.files(entry.images)
        const message = inTurn(live.driver) ? live.driver.steer(entry.text, files, entry.references, entry.literalSlashPrompt)
          : live.driver.send(entry.text, files, entry.references, entry.literalSlashPrompt)
        const sent = this.dispatch(live, message, entry.ref, entry.images, entry.references, false, entry.deliveryAttempt, entry.literalSlashPrompt)
        this.flush(live)
        await sent
      }
      catch (error) {
        this.holdQueued(live, entry, queue)
        this.flush(live)
        throw error
      }
      return
    }
    this.record(live, { dir: 'queue', at: this.now(), text: null, ref: entry.ref, release: true })
    this.pump(live)
    this.flush(live)
  }

  // Replaces a persisted notice in a live or ended stage. Retry actions must disappear only after
  // a new process is ready, so a failed reconnect remains retryable.
  updateNotice(stage: ChatStage, record: Extract<ChatRecord, { dir: 'note' }>): void {
    this.amend(stage, record, record.id)
  }

  // An item of Antumi's own added to a live or ended stage, kept in its log as it is (a plugin's card).
  addItem(stage: ChatStage, item: ChatItem): void {
    this.amend(stage, { dir: 'item', at: item.at, item }, item.id)
  }

  private amend(stage: ChatStage, record: Extract<ChatRecord, { dir: 'note' | 'item' | 'queue' }>, id: string | undefined): void {
    const live = [...this.lives.values()].find((candidate) => candidate.stageId === stage.stageId)
    if (live) {
      this.record(live, record)
      this.flush(live)
      return
    }
    const log = ChatLog.of(this.sessionsRoot, stage.conversationId, stage.stageId)
    log.append([record])
    const driver = createDriver(stage)
    for (const entry of log.records()) driver.apply(entry)
    this.invalidateHistory(stage.stageId)
    this.remember(stage.stageId, driver)
    const changed = driver.items.drain().items.filter((item) => item.id === id)
    if (changed.length) this.sink.items(stage.conversationId, changed)
  }

  private enqueue(live: Live, text: string, images: readonly ChatImage[], ref: string, references?: ChatReference[], deliveryAttempt?: string, literalSlashPrompt?: boolean): void {
    this.record(live, { dir: 'queue', at: this.now(), text, ref, deliveryAttempt, ...(literalSlashPrompt !== undefined ? { literalSlashPrompt } : {}), ...(images.length ? { images: [...images] } : {}), ...(references?.length ? { references } : {}) })
    this.pump(live)
    this.flush(live)
  }

  private queued(live: Live): ChatQueued[] {
    const state = live.driver.items.list().find((item) => item.kind === 'state')
    return state?.kind === 'state' ? state.queue : []
  }

  private files(images: readonly ChatImage[]): ChatImageFile[] {
    return images.map((image) => ({ ...image, ...this.attachments.fileOf(image.id) }))
  }

  private record(live: Live, record: LoggedRecord): void {
    if (record.dir === 'out' && record.ref) live.pendingReceipts.add(record.ref)
    else if (record.dir === 'receipt' || record.dir === 'undelivered') live.pendingReceipts.delete(record.ref)
    live.driver.apply(record)
    const records: LoggedRecord[] = [record]
    if (record.dir !== 'requests') this.appendTurnRequests(live, record.at, records)
    live.log.append(records)
    live.lastActive = Math.max(live.lastActive, record.at)
  }

  private appendTurnRequests(live: Live, at: number, records: LoggedRecord[]): void {
    const enrich = adapterOf(live.agent).turnRequests
    const providerSessionId = enrich ? live.driver.providerSessionId() : null
    for (const entry of live.driver.takeTurnRequests?.() ?? []) {
      const record: LoggedRecord = { dir: 'requests', at, turn: entry.turn, requests: entry.requests }
      records.push(record)
      live.driver.apply(record)
      if (enrich && providerSessionId && canEnrichRequestOutput(entry.requests.at(-1))) {
        const turnItem = live.driver.items.get(entry.turn)
        const turn = turnItem?.kind === 'turn' ? turnItem : null
        this.enqueueTurnEnrichment(live, enrich, {
          sessionsRoot: this.sessionsRoot,
          conversationId: live.conversationId,
          backend: live.options.backend,
          accountHome: live.accountHome,
          route: live.route,
          providerSessionId,
          turnStartedAt: turn && turn.durationMs !== null ? turn.at - turn.durationMs : null,
          turnEndedAt: turn?.at ?? at,
          requests: entry.requests
        }, entry.turn)
      }
    }
  }

  private enqueueTurnEnrichment(
    live: Live,
    enrich: NonNullable<AgentAdapter['turnRequests']>,
    context: TurnRequestContext,
    turnId: string
  ): void {
    live.turnMetricsQueue = live.turnMetricsQueue
      .then(async () => {
        const requests = await enrich(context)
        if (!requests || !requestsChanged(context.requests, requests) || !existsSync(live.log.file)) return
        const record: LoggedRecord = { dir: 'requests', at: this.now(), turn: turnId, requests }
        if (this.lives.get(live.sessionId) === live) {
          this.record(live, record)
          this.flush(live)
        } else if (this.history.get(live.stageId)?.driver === live.driver) {
          live.log.append([record])
          live.driver.apply(record)
          const changed = live.driver.items.drain().items.filter((item) => item.id === turnId)
          if (changed.length) this.sink.items(live.conversationId, changed)
        } else {
          live.log.append([record])
          this.invalidateHistory(live.stageId)
        }
      })
      .catch(() => { /* Keep driver-collected requests when local session storage is unavailable. */ })
  }

  // Antumi's own question to the user, put to the running stage as an approval: logged first like
  // everything else, so a replay shows it, and answered through answer() rather than the agent.
  // asking hears its id first: a run nobody watches is answered before this returns.
  ask(conversationId: string, ask: AntumiAsk, asking?: (requestId: string) => void): string {
    const live = this.running(conversationId)
    const requestId = `${ANTUMI_REQUEST_PREFIX}${ask.kind}:${randomUUID()}`
    asking?.(requestId)
    this.record(live, { dir: 'ask', at: this.now(), requestId, ask })
    this.flush(live)
    return requestId
  }

  answer(conversationId: string, requestId: string, resolution: AntumiResolution, message?: string, chosen?: string): void {
    const live = this.liveOf(conversationId)
    if (!live) return
    this.record(live, { dir: 'answer', at: this.now(), requestId, resolution, ...(message ? { message } : {}), ...(chosen ? { chosen } : {}) })
    this.flush(live)
  }

  // Antumi's questions a replayed stage left open: nothing waits on them any more.
  cancelAsks(conversationId: string): void {
    const live = this.liveOf(conversationId)
    if (!live) return
    for (const item of live.driver.items.list()) {
      if (item.kind === 'approval' && item.resolution === null && isAntumiRequest(item.requestId)) {
        this.record(live, { dir: 'answer', at: this.now(), requestId: item.requestId, resolution: 'cancelled' })
      }
    }
    this.flush(live)
  }

  // What plugins said of an approval, kept on it in the log; false, changing nothing, once it is
  // answered. A refusal is shown with the denial that follows it (respond flushes both).
  remark(stage: { conversationId: string; stageId: string }, requestId: string, said: Pick<Approval, 'refusedBy' | 'notes'>): boolean {
    const live = this.liveOf(stage.conversationId)
    const item = live?.attached && live.stageId === stage.stageId ? openRequests(live.driver).find((each) => each.requestId === requestId) : undefined
    if (!live || item?.kind !== 'approval') return false
    this.record(live, { dir: 'item', at: this.now(), item: { ...item, ...said, revision: item.revision + 1 } })
    if (!said.refusedBy) this.flush(live)
    return true
  }

  // Whether a message goes into the turn running now rather than after it.
  steerable(conversationId: string): boolean {
    const live = this.liveOf(conversationId)
    return Boolean(live && inTurn(live.driver) && live.driver.canSteer())
  }

  async respond(conversationId: string, requestId: string, answer: ChatAnswer): Promise<void> {
    const live = this.running(conversationId)
    if (live.requestExpiry && live.requestExpiry.at <= this.now()) this.flush(live)
    // A question asked in passing is answered by a message: into the turn while one runs that
    // takes it, after it otherwise. Logged as answered first, so the message does not pass it over.
    const reply = live.driver.replyByMessage?.(requestId, answer)
    if (reply) {
      this.record(live, { dir: 'reply', at: this.now(), requestId, answers: reply.answers })
      this.flush(live)
      const busy = inTurn(live.driver)
      if (reply.text) await this.send(conversationId, reply.text, [], true, busy && live.driver.canSteer(), QUESTION_REPLY_PREFIX + randomUUID())
      return
    }
    const frames = live.driver.respond(requestId, answer)
    const sent = frames.map((frame) => this.write(live, frame))
    this.flush(live)
    await Promise.all(sent)
    await this.waitForOptions(live, frames)
    // An approval between prompts may be the last frame before a queued message can go out.
    this.pump(live)
  }

  // A plan waiting after its turn (as Codex's does) has no turn to end: it is put aside instead.
  async interrupt(conversationId: string): Promise<void> {
    const live = this.running(conversationId)
    const plans = live.driver.waitingPlans?.() ?? []
    if (plans.length > 0) {
      for (const requestId of plans) this.record(live, { dir: 'answer', at: this.now(), requestId, resolution: 'cancelled' })
      this.flush(live)
      return
    }
    let frames: unknown[]
    try {
      frames = live.driver.interrupt()
    } catch (error) {
      // The turn can finish while a stop request is on its way from the client.
      if (error instanceof Rejection && error.reason === 'chat-idle') return
      throw error
    }
    const sent = frames.map((frame) => this.write(live, frame))
    this.flush(live)
    await Promise.all(sent)
  }

  async stopBackground(conversationId: string, itemId: string): Promise<void> {
    const live = this.running(conversationId)
    if (!live.driver.stopBackground) throw new Rejection('chat-no-stop', 'this agent cannot stop its background work on request')
    const sent = live.driver.stopBackground(itemId).map((frame) => this.write(live, frame))
    this.flush(live)
    await Promise.all(sent)
  }

  // A note of Antumi's own in the running chat.
  note(conversationId: string, level: 'info' | 'warning' | 'error', text: string): void {
    const live = this.running(conversationId)
    this.record(live, { dir: 'note', at: this.now(), level, text })
    this.flush(live)
  }

  // What names a user message to an agent that takes its session back in place (ChatDriver.rewindTarget).
  rewindTarget(stage: ChatStage, ref: string): unknown {
    return this.driverOf(stage).rewindTarget?.(ref) ?? null
  }

  // Has the running agent take its session back to just before a message, and waits for its answer.
  // Where its request goes on with the text, the text goes as the message with this ref: true then.
  async rewindTo(conversationId: string, target: unknown, text: string, files: boolean, ref: string = randomUUID(), references?: ChatReference[]): Promise<boolean> {
    const live = this.running(conversationId)
    if (!live.driver.rewindTo || !live.driver.rewound) throw new Rejection('rewind-unsupported', 'this agent cannot take its session back')
    const { frame, sends } = live.driver.rewindTo(target, text, files)
    const sent = sends ? this.dispatch(live, { wire: frame, logged: frame }, ref, [], references) : this.write(live, frame)
    this.flush(live)
    await sent
    const until = Date.now() + 30_000
    while (true) {
      const answer = live.driver.rewound(frame)
      if (answer === null) return sends
      if (answer === NO_FILES_TO_REWIND) throw new Rejection('rewind-no-files', answer)
      if (answer !== 'pending') throw new Rejection('rewind-failed', answer)
      if (this.liveOf(conversationId) !== live) throw new Rejection('chat-not-running')
      if (Date.now() >= until) throw new Rejection('rewind-timeout', 'Agent 没有回应回退会话的请求')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  // The checkpoint an agent took of the files as a message went out (ChatDriver.checkpointOf).
  checkpoint(stage: ChatStage, ref: string): string | null {
    return this.driverOf(stage).checkpointOf?.(ref) ?? null
  }

  // Has the running agent put its files back as they were at a checkpoint, or with dryRun only say
  // what that would change, and waits for its answer.
  async rewindFiles(conversationId: string, checkpoint: string, dryRun: boolean): Promise<FileRewind> {
    const live = this.running(conversationId)
    if (!live.driver.rewindFiles || !live.driver.fileRewind) throw new Rejection('rewind-no-files', 'this agent keeps no checkpoints of its files')
    const frame = live.driver.rewindFiles(checkpoint, dryRun)
    const sent = this.write(live, frame)
    this.flush(live)
    await sent
    const until = Date.now() + 20_000
    while (true) {
      const answer = live.driver.fileRewind(frame)
      if (answer !== 'pending') return answer
      if (this.liveOf(conversationId) !== live) throw new Rejection('chat-not-running')
      if (Date.now() >= until) throw new Rejection('rewind-timeout', 'Agent 没有回应撤回文件的请求')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  async setOption(conversationId: string, option: ChatOption, value: string): Promise<void> {
    const live = this.running(conversationId)
    const frames = live.driver.setOption(option, value)
    this.record(live, { dir: 'option', at: this.now(), option, value })
    const sent = frames.map((frame) => this.write(live, frame))
    this.flush(live)
    await Promise.all(sent)
    await this.waitForOptions(live, frames)
  }

  private async waitForOptions(live: Live, frames: readonly unknown[]): Promise<void> {
    if (live.driver.optionResult) {
      const until = Date.now() + 20_000
      for (const frame of frames) {
        while (true) {
          const result = live.driver.optionResult(frame)
          if (result.error) throw new Rejection('chat-option-failed', result.error)
          if (!result.pending) break
          if (this.liveOf(live.conversationId) !== live) throw new Rejection('chat-not-running')
          if (Date.now() >= until) throw new Rejection('chat-option-timeout', 'Agent 未确认配置变更')
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
      }
    }
  }

  private running(conversationId: string): Live {
    const live = this.liveOf(conversationId)
    if (!live?.attached) throw new Rejection('chat-not-running', 'no agent is running here; conversations.continue (tasks.resumeChat for a task) starts it')
    return live
  }

  private liveOf(conversationId: string): Live | undefined {
    return [...this.lives.values()].find((live) => live.conversationId === conversationId)
  }

  private feed(live: Live, offset: number, data: string): void {
    const { lines, gap } = live.framer.feed(offset, data)
    this.read(live, lines, gap)
  }

  private read(live: Live, lines: ReadonlyArray<{ text: string; end: number }>, gap: boolean): void {
    const records: LoggedRecord[] = []
    const gapNote = 'core 不在线时有一部分输出没能保存下来'
    this.tap(live, [...(gap ? [{ dir: 'note' as const, text: gapNote }] : []), ...lines.map((line) => ({ dir: 'stdout' as const, text: line.text }))])
    if (gap) {
      const note: LoggedRecord = { dir: 'note', at: this.now(), level: 'warning', text: gapNote }
      live.driver.apply(note)
      records.push(note)
    }
    let end: number | null = null
    const busy = live.driver.activity() !== 'idle'
    for (const line of lines) {
      end = line.end
      let frame: unknown
      try {
        frame = JSON.parse(line.text)
      } catch {
        // Not a frame: a CLI that prints a warning on stdout, say.
        continue
      }
      const at = this.now()
      const before = live.driver.activity()
      const previousRef = live.driver.activeTurnRef?.()
      const awaitingUser = [...live.pendingReceipts].filter((ref) => !live.driver.items.get(`u:${ref}`))
      live.driver.apply({ dir: 'in', at, frame })
      const nextRef = live.driver.activeTurnRef?.()
      if (live.attached && nextRef && nextRef !== previousRef) this.sink.prompt?.(live, nextRef)
      // A frame of the turn shows it is alive; config answers and rate-limit ticks do not count.
      if (live.stuck && nextRef === live.stuck.ref && live.driver.turnSignal?.(frame, 'in') === 'turn') {
        live.stuck.lastDataAt = at
        live.stuck.noticed = false
      }
      this.watchFrame(live, frame, at)
      if (before !== 'idle' && live.driver.activity() === 'idle') this.watchEnded(live, at)
      const kept = live.driver.logged(frame)
      if (kept !== null) records.push({ dir: 'in', at, frame: kept, end: line.end })
      this.appendTurnRequests(live, at, records)
      // Only agent output can confirm a turn or a steer. A local exit must remain uncertain.
      const confirmed = awaitingUser.filter((ref) => live.driver.items.get(`u:${ref}`))
      if (previousRef && previousRef !== nextRef && live.pendingReceipts.has(previousRef)) confirmed.push(previousRef)
      for (const ref of confirmed) {
        const receipt: LoggedRecord = { dir: 'receipt', at, ref }
        records.push(receipt)
        live.pendingReceipts.delete(ref)
        live.driver.apply(receipt)
      }
      // An agent that answers for a message (ChatOutgoing.answered) may turn it down instead.
      const refused = awaitingUser.filter((ref) => live.driver.items.delivery(ref) === 'undelivered')
      const queue = refused.length ? this.queued(live) : []
      for (const ref of refused) {
        const undelivered: LoggedRecord = { dir: 'undelivered', at, ref, ...(queue.some((entry) => entry.ref === ref) ? { requeued: true } : {}) }
        records.push(undelivered)
        live.pendingReceipts.delete(ref)
        live.driver.apply(undelivered)
      }
    }
    live.log.append(records)
    // What the driver drops of an idle agent (ZCode's minutely resource samples) is no activity,
    // or it would never count as idle; a turn's dropped frames are.
    if (records.length || (lines.length && (busy || live.driver.activity() !== 'idle'))) live.lastActive = this.now()
    if (end !== null) this.sink.offset(live.stageId, end)
  }

  // Sends what the driver says is owed (the handshake, say), and a queued message the agent can
  // now take. Each goes into the log before it goes out, so none is sent twice.
  private pump(live: Live): void {
    if (this.lives.get(live.sessionId) !== live) return
    for (const frame of live.driver.due()) {
      void this.write(live, frame).catch(ignore)
    }
    this.askHeld(live)
    if (this.sink.maySendQueued?.(live.sessionId) === false) return
    const queued = live.driver.queuedToSend()
    if (!queued) return
    const queue = this.queued(live)
    try {
      this.assertDelivery(live, queued.ref)
      if (live.driver.items.get(`u:${queued.ref}`)) {
        this.record(live, { dir: 'queue', at: this.now(), ref: queued.ref, text: null })
        this.pump(live)
        return
      }
      void this.dispatch(live, live.driver.send(queued.text, this.files(queued.images), queued.references, queued.literalSlashPrompt), queued.ref, queued.images, queued.references, false, queued.deliveryAttempt, queued.literalSlashPrompt).catch(ignore)
    } catch (error) {
      // Keep the message and its attachments for an explicit retry, including offline sends.
      this.holdQueued(live, queued, queue)
      this.record(live, { dir: 'note', at: this.now(), level: 'error', text: `排队的消息没能发出：${error instanceof Error ? error.message : String(error)}` })
    }
  }

  // Puts the calls the agent holds to the plugins, each once. The agent waits meanwhile, so a call
  // is let go wherever there is nobody to ask or the asking fails.
  private askHeld(live: Live): void {
    for (const call of [...live.driver.heldCalls?.() ?? []]) {
      if (live.asking.has(call.requestId)) continue
      let asked: Promise<ToolVerdict> | null = null
      try { asked = this.sink.held?.(live, call) ?? null }
      catch (error) { console.error(`[antumi-core] a held call was let go unasked: ${error instanceof Error ? error.message : String(error)}`) }
      if (!asked) {
        this.settleHeld(live, call, null)
        continue
      }
      live.asking.add(call.requestId)
      void asked.catch(() => null).then((verdict) => {
        live.asking.delete(call.requestId)
        if (verdict && !verdict.refusedBy && call.toolItemId) live.noted.set(call.toolItemId, verdict.notes)
        // Taken back while they were asked, or its process gone, it is nobody's to answer.
        if (this.lives.get(live.sessionId) === live && live.driver.heldCalls?.().some((each) => each.requestId === call.requestId)) this.settleHeld(live, call, verdict?.refusedBy ?? null)
        // Letting the call go flushes nothing, and the agent may never send another frame.
        this.watchStuck(live)
      })
    }
  }

  // With the daemon out of reach nothing is logged and the call stays held: asked about again once
  // its output is read on.
  private settleHeld(live: Live, call: HeldCall, refusedBy: PluginRemark | null): void {
    try { void this.write(live, live.driver.settleCall?.(call.requestId, refusedBy ? pluginDenial(refusedBy, call.title) : null)).catch(ignore) }
    catch { return }
    if (!refusedBy) return
    // The agent never asked, so the refusal gets a request of its own to show on, already answered.
    const at = this.now()
    const { requestId, tool, title, toolItemId } = call
    this.record(live, { dir: 'item', at, item: { id: `a:${requestId}`, stageId: live.stageId, revision: 1, at, kind: 'approval', requestId, tool, title, detail: null, toolItemId, decisions: ['deny'], resolution: 'denied', refusedBy } })
    this.flush(live)
  }

  // What plugins noted on this call as the agent held it; undefined where none was asked then.
  notedOn(conversationId: string, toolItemId: string): readonly PluginRemark[] | undefined {
    return this.liveOf(conversationId)?.noted.get(toolItemId)
  }

  private write(live: Live, frame: unknown, ref?: string): Promise<unknown> {
    return this.dispatch(live, { wire: frame, logged: frame }, ref)
  }

  private holdQueued(live: Live, entry: Omit<ChatQueued, 'held'>, original: readonly ChatQueued[]): void {
    const queue = this.queued(live).filter((each) => each.ref !== entry.ref)
    const preceding = new Set(original.slice(0, original.findIndex((each) => each.ref === entry.ref)).map((each) => each.ref))
    const next = queue.find((each) => !preceding.has(each.ref))
    // Restore its position without clearing messages that a crash could otherwise lose.
    this.record(live, { dir: 'queue', at: this.now(), ...entry, held: true, ...(next ? { before: next.ref } : {}) })
    for (const each of queue) this.record(live, { dir: 'queue', at: this.now(), ...each, held: true })
  }

  // Logged and applied before it is written, so a crash in between cannot send it twice.
  private dispatch(live: Live, message: ChatOutgoing, ref?: string, images: readonly ChatImage[] = [], references?: ChatReference[], strict = false, deliveryAttempt?: string, literalSlashPrompt?: boolean): Promise<unknown> {
    // A disconnected daemon must not leave a logged message that deduplication treats as sent.
    this.daemon.assertConnected?.()
    const queue = this.queued(live)
    const queued = ref ? queue.find((entry) => entry.ref === ref) : undefined
    const rollback = ref && !inTurn(live.driver) ? this.sink.prompt?.(live, ref) : undefined
    this.record(live, { dir: 'out', at: this.now(), frame: message.logged, deliveryAttempt, literalSlashPrompt, ...(ref ? { ref } : {}), ...(images.length ? { images: [...images] } : {}), ...(references?.length ? { references } : {}), ...(strict ? { strict } : {}) })
    if (strict && ref) {
      live.steers.set(ref, this.now())
      this.flushAfter(live, STEER_TIMING.answerMs)
    }
    const turns = adapterOf(live.agent).turns
    const timeout = turns?.firstFrameTimeoutMs
    const signal = timeout ? live.driver.turnSignal?.(message.logged, 'out') : null
    if (timeout && signal === 'prompt') this.watchPrompt(live, ref ?? this.rpcId(message.logged) ?? 'prompt', timeout, turns?.firstFrameNoticeMs)
    else if (signal === 'session-load' || signal === 'session-new') this.trace(live, `${signal}-sent`)
    else if (signal === 'cancel') {
      this.clearWatchTimer(live)
      this.trace(live, 'session-cancel-sent')
    }
    const line = JSON.stringify(message.wire)
    this.tap(live, [{ dir: 'stdin', text: line }])
    return this.daemon.request('write', { sessionId: live.sessionId, data: `${line}\n` }).then((result) => {
      if (ref && !message.answered) {
        this.record(live, { dir: 'receipt', at: this.now(), ref })
        this.flush(live)
      }
      return result
    }).catch((error: unknown) => {
      // Only this rejection proves the handler never reached the process. A lost reply does not.
      const missing = error instanceof Rejection && error.reason === 'session-not-found'
      if (ref && message.answered) {
        // A failed write of a message sent again since says nothing of the new one.
        const latest = live.log.deliveryRecords().findLast((record) => record.dir === 'out' && record.ref === ref)
        if (latest?.dir === 'out' && this.rpcId(latest.frame) !== this.rpcId(message.logged)) return
      }
      if (ref && (live.driver.items.delivery(ref) === 'submitted' || (message.answered && live.driver.items.delivery(ref) === 'undelivered'))) {
        if (missing) this.loseSession(live)
        return
      }
      rollback?.()
      if (missing && ref) this.record(live, { dir: 'undelivered', at: this.now(), ref })
      if (queued) this.holdQueued(live, queued, queue)
      this.record(live, {
        dir: 'note', at: this.now(), id: `send-failed:${ref ?? this.rpcId(message.logged) ?? 'control'}`, level: 'error',
        text: missing ? 'Agent 会话已失效，这条消息没有送达。请重新连接后重试。' : '提交结果未能确认，消息可能已经送达。请先停止或检查当前回合，避免重复执行。',
        ...(missing && ref && live.driver.items.get(`u:${ref}`) ? { action: { kind: 'retryTurn', userItemId: `u:${ref}` } } : {})
      })
      // The process may have exited before its write rejection arrived; still publish the failure.
      this.flush(live)
      if (missing) this.loseSession(live)
      if (missing) throw error
      throw new Rejection('delivery-uncertain', error instanceof Error ? error.message : String(error))
    })
  }

  private loseSession(live: Live): void {
    if (this.lives.get(live.sessionId) !== live) return
    this.end(live, null)
    this.sink.sessionLost?.(live, live.sessionId)
  }

  private tap(live: Live, entries: Parameters<WireTap['record']>[2]): void {
    this.wire?.record(live.conversationId, live.stageId, entries)
  }

  private expireRequests(live: Live): void {
    if (!live.driver.requestDeadlines) return
    const now = this.now()
    let next = Infinity
    for (const { requestId, at } of live.driver.requestDeadlines()) {
      if (at <= now) this.record(live, { dir: 'answer', at, requestId, resolution: 'cancelled' })
      else next = Math.min(next, at)
    }
    if (live.requestExpiry?.at === next) return
    if (live.requestExpiry) clearTimeout(live.requestExpiry.timer)
    live.requestExpiry = undefined
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => {
      live.requestExpiry = undefined
      this.flush(live)
      this.pump(live)
    }, Math.min(next - now, 2_147_483_647))
    timer.unref()
    live.requestExpiry = { at: next, timer }
  }

  // Marks the reply of a turn that ended with nothing to say, in the log too, for clients to show it
  // as that. Returns whether nobody is to be told of the turn: not where it left something asked.
  private markQuiet(live: Live, turnId: string): boolean {
    const items = live.driver.items.list()
    const turn = { stageId: live.stageId, id: turnId }
    const reply = turnReplyItem(items, turn)
    const unanswered = reply && isQuietReply(reply.text) && !userSteered(items, turn) ? this.sink.unanswered?.(live, turnId) : null
    if (!reply || !unanswered) return false
    this.record(live, { dir: 'item', at: this.now(), item: { ...reply, quiet: true, revision: reply.revision + 1 } })
    return !unanswered.asks && asksOf(live.driver).length === 0
  }

  private flush(live: Live): void {
    this.expireRequests(live)
    const changed = live.driver.items.drain()
    const failedTurns: Extract<ChatItem, { kind: 'turn' }>[] = []
    const previousTurn = live.lastTurn
    let compacted = false
    for (const item of changed.items) {
      if (isCompaction(item) && !live.compactions.has(item.id)) {
        live.compactions.add(item.id)
        compacted = true
      }
      if (item.kind !== 'turn' || live.settledTurns.has(item.id)) continue
      live.settledTurns.add(item.id)
      live.lastTurn = { stageId: item.stageId, id: item.id, state: item.state, ...(item.state === 'completed' && this.markQuiet(live, item.id) ? { quiet: true } : {}) }
      // A usage limit has its own card, from which core goes on by itself: not a failure to tell of.
      if (item.state === 'failed' && !live.driver.items.get(`limit:${item.id.replace(/^turn:/, '')}`)) failedTurns.push(item)
    }
    const ref = live.driver.activeTurnRef?.()
    const turnStartedAt = ref ? live.driver.items.get(`u:${ref}`)?.at ?? null : null
    const interruptTurnKey = live.driver.interruptTurnKey?.() ?? null
    const turnStartChanged = live.turnStartedAt !== turnStartedAt || live.interruptTurnKey !== interruptTurnKey
    live.interruptTurnKey = interruptTurnKey
    live.turnStartedAt = turnStartedAt
    const progress = changed.deltas.length > 0 || changed.items.some((item) => item.kind === 'assistant' || item.kind === 'reasoning' || item.kind === 'tool' || item.kind === 'approval' || item.kind === 'question' || (item.kind === 'notice' && !item.routineRun && item.id !== `silent:${live.driver.activeTurnRef?.()}`))
    this.watchSilence(live, progress)
    const silentSince = live.silence?.noticed ? live.silence.since : null
    this.watchStuck(live)
    const stuckSince = live.stuck?.noticed ? live.stuck.lastDataAt : null
    const diagnostic = live.driver.items.drain()
    const items = [...changed.items, ...diagnostic.items]
    const deltas = changed.deltas
    if (items.length) this.sink.items(live.conversationId, items)
    deltas.forEach((delta) => this.sink.delta(live.conversationId, live.stageId, delta.itemId, delta.append))
    const provider = live.driver.providerSessionId()
    if (provider && provider !== live.provider) {
      live.provider = provider
      this.sink.provider(live, provider)
    }
    if (compacted) this.sink.compacted?.(live)
    const messages = live.driver.takeMessages()
    if (messages.length) this.sink.messages(live, messages)
    this.sink.settled?.(live, items)
    const usage = live.driver.takeUsage?.()
    if (usage) this.sink.usage(live, usage)
    const activity = live.driver.activity()
    const suggestion = live.driver.suggestion?.() ?? null
    const requests = [...(activity === 'awaiting' ? openRequests(live.driver).map((item) => item.requestId) : []), ...asksOf(live.driver).map((item) => item.requestId)].join(' ')
    const doing = activity === 'running' ? JSON.stringify(doingOf(live.driver)) : ''
    const between = betweenTurns(live.driver)
    const planActionable = this.livePlanActionable(live)
    const steering = this.steerState(live)
    if (silentSince !== live.silentSince || stuckSince !== live.stuckSince || activity !== live.activity || suggestion !== live.suggestion || requests !== live.requests || doing !== live.doing || between !== live.betweenTurns || planActionable !== live.planActionable || steering !== live.steering || turnStartChanged || previousTurn !== live.lastTurn) {
      live.steering = steering
      live.silentSince = silentSince
      live.stuckSince = stuckSince
      live.activity = activity
      live.suggestion = suggestion
      live.requests = requests
      live.doing = doing
      live.betweenTurns = between
      live.planActionable = planActionable
      this.sink.activity(live.conversationId)
    }
    for (const turn of failedTurns) this.sink.turnFailed?.(live, turn)
    if (live.driver.ready()) {
      live.started?.resolve()
      live.started = null
    }
    const failure = live.driver.failure()
    if (failure && live.started) {
      live.started.reject(this.startFailure(live, failure, false))
      live.started = null
    }
  }

  private end(live: Live, code: number | null): void {
    if (live.silence) clearTimeout(live.silence.timer)
    this.clearStuck(live)
    this.clearWatchTimer(live)
    const last = live.framer.flush()
    if (last) this.read(live, [last], false)
    const at = this.now()
    this.watchEnded(live, at)
    const exitRecord: LoggedRecord = { dir: 'exit', at, code, stderr: live.stderr.slice(-2000) }
    this.tap(live, [{ dir: 'exit', text: JSON.stringify({ code }) }])
    live.driver.apply(exitRecord)
    const records: LoggedRecord[] = [exitRecord]
    this.appendTurnRequests(live, at, records)
    live.log.append(records)
    // Before flush, which would fail the start as if the agent were still running.
    live.started?.reject(this.startFailure(live, live.driver.failure() ?? 'exited'))
    live.started = null
    this.flush(live)
    // The stage is all in its log now: keep what a restart would otherwise replay it for.
    ChatStageSnapshot.of(this.sessionsRoot, live.conversationId, live.stageId)?.write(live.log.file, summarize(live.driver))
    this.lives.delete(live.sessionId)
    this.clearSilence(live)
    this.remember(live.stageId, live.driver)
    this.sink.activity(live.conversationId)
    // Everything is in the log now; the daemon can let go of the output it kept.
    void this.daemon.request('release', { sessionId: live.sessionId }).catch(ignore)
  }

  // chat-session-lost: the start can be tried again as a new session (ConversationService.start).
  private startFailure(live: Live, failure: string, exited = true): Rejection {
    const lost = live.driver.sessionLost?.() ?? false
    const permanent = !lost && live.driver.permanentFailure?.() === true
    return this.withSnapshot(live, new Rejection(lost ? 'chat-session-lost' : 'chat-start-failed', lost ? failure : this.failureText(live, failure, exited), undefined, undefined, permanent))
  }

  private withSnapshot(live: Live, rejection: Rejection): Rejection {
    this.startFailures.set(rejection, this.snapshot(live))
    return rejection
  }

  // Read only when a start fails: the stage is new, so its log is short.
  private snapshot(live: Live): ChatStartSnapshot {
    return { at: this.now(), stderr: stderrExcerpt(live.stderrHead, live.stderr, live.stderrTotal), records: recentFrames(live.log.records()) }
  }

  // What the stage of a failed start looked like when it failed: kept with the rejection, else
  // read from the stage while it is still here.
  startSnapshot(error: unknown, sessionId: string): ChatStartSnapshot | null {
    const kept = error instanceof Error ? this.startFailures.get(error) : undefined
    if (kept) return kept
    const live = this.lives.get(sessionId)
    return live ? this.snapshot(live) : null
  }

  private failureText(live: Live, failure: string, exited: boolean): string {
    const stderr = stripAnsi(live.stderr)
    const explained = live.driver.explainFailure?.(stderr)
    if (explained) return explained
    // Still running, the agent was stopped by what the driver saw; its stderr is only what it logged.
    if (!exited) return failure
    const tail = stderr.trim().split('\n').slice(-5).join('\n')
    return tail || failure
  }

  private remember(stageId: string, driver: ChatDriver, cut?: { at: number; driver: ChatDriver }): void {
    if (!this.messageIds.has(stageId)) this.indexMessages(stageId, driver.items.messageIds())
    this.history.delete(stageId)
    this.history.set(stageId, { driver, ...(cut ? { cut } : {}) })
    for (const oldest of this.history.keys()) {
      if (this.history.size <= HISTORY_CACHE) break
      this.history.delete(oldest)
    }
  }

  private indexMessages(stageId: string, ids: Set<string>): void {
    this.messageIds.set(stageId, ids)
    for (const oldest of this.messageIds.keys()) {
      if (this.messageIds.size <= MESSAGE_INDEX_CACHE) break
      this.messageIds.delete(oldest)
    }
  }

  private withinStartTimeout(live: Live, started: Promise<void>, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(this.withSnapshot(live, new Rejection('chat-start-timeout', live.driver.startWaitsFor?.() ?? 'the agent did not start in time'))), timeoutMs)
      timer.unref()
      started.then(resolve, reject).finally(() => clearTimeout(timer))
    })
  }

  private rpcId(frame: unknown): string | null {
    if (typeof frame !== 'object' || frame === null) return null
    const id = Reflect.get(frame, 'id')
    return typeof id === 'string' || typeof id === 'number' ? String(id) : null
  }

  private clearSilence(live: Live): void {
    if (live.silence) clearTimeout(live.silence.timer)
    live.silence = null
  }

  private watchSilence(live: Live, progress: boolean): void {
    const ref = live.driver.activeTurnRef?.()
    if (!ref || this.lives.get(live.sessionId) !== live) {
      if (live.silence?.noticed) this.record(live, { dir: 'note', at: this.now(), id: `silent:${live.silence.ref}`, level: 'info', text: '这一轮已结束。' })
      this.clearSilence(live)
      return
    }
    if (live.silence?.ref === ref && !progress) return
    const previous = live.silence
    this.clearSilence(live)
    if (previous?.noticed) {
      this.record(live, { dir: 'note', at: this.now(), id: `silent:${previous.ref}`, level: 'info', text: 'Agent 已有新的进展。' })
    }
    const at = this.now()
    const timer = setTimeout(() => {
      if (this.lives.get(live.sessionId) !== live || live.driver.activeTurnRef?.() !== ref) return
      const waiting = live.driver.activity() === 'awaiting'
      const tool = live.driver.items.list().some((item) => item.kind === 'tool' && item.status === 'running' && !item.background)
      if (waiting || tool) return
      if (live.silence) live.silence.noticed = true
      this.record(live, {
        dir: 'note', at: this.now(), id: `silent:${ref}`, level: 'warning',
        text: `${agentDescriptor(live.agent).label} 已有 5 分钟没有新的可见进展（上次进展：${new Date(at).toISOString()}）。它可能仍在思考或等待服务响应；可以继续等待，也可以停止本轮。Antumi 不会自动重发。`
      })
      this.flush(live)
    }, SILENCE_NOTICE_MS)
    timer.unref()
    live.silence = { ref, timer, noticed: false, since: at }
  }

  private clearStuck(live: Live): void {
    if (live.stuck?.timer) clearTimeout(live.stuck.timer)
    live.stuck = null
  }

  // A turn that gets no frame of its own for long enough, while it runs and waits on nobody, may be
  // stuck. Only agents whose driver tells a turn's frames apart (ChatDriver.turnSignal) are watched.
  // Waiting on the user or a plugin ends the watch, and going on starts a fresh one.
  private watchStuck(live: Live): void {
    const ref = live.driver.activeTurnRef?.()
    if (!ref || !live.driver.turnSignal || this.lives.get(live.sessionId) !== live || live.driver.activity() !== 'running' || live.asking.size > 0) {
      this.clearStuck(live)
      return
    }
    if (live.stuck?.ref !== ref) {
      this.clearStuck(live)
      live.stuck = { ref, lastDataAt: this.now(), noticed: false, timer: null }
    }
    const watch = live.stuck
    if (watch && !watch.noticed && !watch.timer) this.scheduleStuck(live, watch, watch.lastDataAt + STUCK_TIMING.noticeMs)
  }

  // Frames only move lastDataAt; the timer works out what is left when it fires, so a streaming
  // turn costs no timer and no look through the items per frame.
  private scheduleStuck(live: Live, watch: StuckWatch, due: number): void {
    watch.timer = setTimeout(() => {
      watch.timer = null
      if (live.stuck !== watch) return
      const now = this.now()
      // This late, the computer slept: the agent could send nothing either, so it gets a new wait.
      if (now - due >= STUCK_TIMING.sleptMs) watch.lastDataAt = now
      const tool = live.driver.items.list().some((item) => item.kind === 'tool' && item.status === 'running' && !item.background)
      const stuckAt = watch.lastDataAt + (tool ? STUCK_TIMING.toolNoticeMs : STUCK_TIMING.noticeMs)
      if (now >= stuckAt) {
        watch.noticed = true
        this.flush(live)
        return
      }
      // Never further off than noticeMs: the tool may end long before its own limit.
      this.scheduleStuck(live, watch, Math.min(stuckAt, now + STUCK_TIMING.noticeMs))
    }, Math.max(0, due - this.now()))
    watch.timer.unref()
  }

  private watchPrompt(live: Live, ref: string, timeout: number, noticeAfter?: number): void {
    this.clearWatchTimer(live)
    const watch: TurnWatch = {
      ref,
      promptSentAt: this.now(),
      firstFrameAt: null,
      lastFrameAt: null,
      noticed: false,
      stalled: false,
      timer: null
    }
    const early = noticeAfter !== undefined && noticeAfter < timeout
    watch.timer = early
      ? setTimeout(() => this.waiting(live, watch, noticeAfter, timeout), noticeAfter)
      : setTimeout(() => this.stalled(live, watch, timeout), timeout)
    watch.timer.unref()
    live.watch = watch
    this.trace(live, 'prompt-sent', watch)
  }

  private watchFrame(live: Live, frame: unknown, at: number): void {
    const watch = live.watch
    if (!watch || watch.stalled) return
    if (live.driver.turnSignal?.(frame, 'in') !== 'turn') return
    watch.lastFrameAt = at
    if (watch.firstFrameAt !== null) {
      this.trace(live, 'last-activity', watch)
      return
    }
    watch.firstFrameAt = at
    if (watch.timer) clearTimeout(watch.timer)
    watch.timer = null
    this.trace(live, 'first-frame', watch)
    if (watch.noticed) {
      this.stallNotice(live, watch, 'info', `${agentDescriptor(live.agent).label} 过了 ${Math.round((at - watch.promptSentAt) / 1000)} 秒才开始回应。`, null)
    }
  }

  private watchEnded(live: Live, at: number): void {
    const watch = live.watch
    if (!watch) return
    watch.lastFrameAt ??= at
    if (watch.timer) clearTimeout(watch.timer)
    watch.timer = null
    this.trace(live, 'turn-ended', watch)
    live.watch = null
    // Stopped by the user while it was still silent: what is left to offer is a retry.
    if (watch.noticed && !watch.stalled && watch.firstFrameAt === null) {
      this.stallNotice(live, watch, 'warning', `${agentDescriptor(live.agent).label} 一直没有回应，这一轮已停止。Antumi 不会自动重发，以免重复执行已经开始的操作。`, 'retry')
    }
  }

  // Not answered yet, but maybe only slow: the user may wait on, or stop it now and try again. It
  // is stopped anyway once the full timeout has passed.
  private waiting(live: Live, watch: TurnWatch, after: number, timeout: number): void {
    if (this.lives.get(live.sessionId) !== live || live.watch !== watch || watch.firstFrameAt !== null) return
    watch.noticed = true
    watch.timer = setTimeout(() => this.stalled(live, watch, timeout), timeout - after)
    watch.timer.unref()
    const label = agentDescriptor(live.agent).label
    this.stallNotice(live, watch, 'info', `${label} ${Math.round(after / 1000)} 秒还没有回应，可能是它那边较慢。可以再等等，${Math.round(timeout / 1000)} 秒仍没有回应会自动停止；也可以现在停止并重试。`, 'stop')
    this.trace(live, 'first-frame-waiting', watch)
    this.flush(live)
  }

  private stalled(live: Live, watch: TurnWatch, timeout: number): void {
    if (this.lives.get(live.sessionId) !== live || live.watch !== watch || watch.firstFrameAt !== null) return
    watch.timer = null
    watch.stalled = true
    this.stallNotice(live, watch, 'warning', `${agentDescriptor(live.agent).label} ${Math.round(timeout / 1000)} 秒没有回应，本轮正在停止。Antumi 不会自动重发，以免重复执行已经开始的操作。`, 'retry')
    this.trace(live, 'first-frame-timeout', watch)
    let frames: unknown[] = []
    try {
      frames = live.driver.interrupt()
    } catch {
      // The turn ended while the timeout callback was entering.
    }
    this.flush(live)
    // Let the owner mark this as an intentional stop before the agent has a chance to exit from
    // the cancellation frame; otherwise that clean exit could briefly look like a crash.
    this.sink.turnStalled?.(live.conversationId, live.sessionId)
    void Promise.all(frames.map((frame) => this.write(live, frame))).catch(ignore)
  }

  // One notice per watched turn, rewritten as it goes: waiting, then answered late or stopped.
  private stallNotice(live: Live, watch: TurnWatch, level: 'info' | 'warning', text: string, offer: 'stop' | 'retry' | null): void {
    this.record(live, {
      dir: 'note',
      at: this.now(),
      id: `${live.agent}-stalled:${watch.ref}`,
      level,
      text,
      action: offer ? { kind: 'retryTurn', userItemId: `u:${watch.ref}`, ...(offer === 'stop' ? { stop: true } : {}) } : null
    })
  }

  private clearWatchTimer(live: Live): void {
    if (live.watch?.timer) clearTimeout(live.watch.timer)
    if (live.watch) live.watch.timer = null
  }

  private trace(live: Live, phase: string, watch: TurnWatch | null = live.watch): void {
    this.tap(live, [{
      dir: 'note',
      text: JSON.stringify({
        event: `${live.agent}-lifecycle`,
        phase,
        sessionId: live.sessionId,
        ...(watch ? {
          ref: watch.ref,
          promptSentAt: watch.promptSentAt,
          firstFrameAt: watch.firstFrameAt,
          lastFrameAt: watch.lastFrameAt
        } : {})
      })
    }])
  }
}

// What an ended stage left open when its agent went (one killed with core down leaves no exit to
// close them): text it was still streaming is all it will say, and nothing can answer its requests now.
function settledItems(items: ChatItem[], leftOpen: (requestId: string) => boolean): ChatItem[] {
  return items.filter(item => item.kind !== 'assistant' || !item.id.startsWith(BACKGROUND_ASSISTANT_PREFIX) || item.text.trim()).map((item) => {
    if (item.kind === 'tool' && item.status === 'running') return { ...item, status: 'interrupted' as const }
    if ((item.kind === 'reasoning' || item.kind === 'assistant') && item.streaming) return { ...item, streaming: false }
    if (item.kind === 'approval' && item.resolution === null) return { ...item, resolution: 'cancelled' as const }
    if (item.kind === 'question' && item.resolution === null && !leftOpen(item.requestId)) return { ...item, resolution: 'cancelled' as const }
    return item
  })
}
