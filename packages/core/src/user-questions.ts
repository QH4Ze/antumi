import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from './sqlite-database'
import { z } from 'zod'
import {
  ChatQuestion, MAX_OPEN_PROPOSALS, Proposal, ProposalOutcome, UserQuestionState, UserQuestionsInput, declinedProposalNote, dismissedQuestionNote, proposalChoice, proposalItem,
  proposalName, proposalReply, proposalRequestId, userAnswerMessage, userQuestionItem, userQuestionRequestId,
  type ChatItem, type Conversation, type ConversationRequest, type EditedProposal, type ProposalKind
} from '@antumi/protocol'
import { QUESTION_REPLY_PREFIX, type ChatAnswer } from './chat-driver'
import type { ConversationService } from './conversation-service'
import { midTurn } from './delegation-delivery-service'
import type { Made, Proposals } from './proposals'
import { Rejection } from './rejection'

const Row = z.object({
  id: z.string(), conversationId: z.string(), stageId: z.string(), runId: z.string().nullable(),
  asked: z.string(), state: UserQuestionState, answers: z.string().nullable(),
  proposal: z.string().nullable(), outcome: z.string().nullable(), askedAt: z.number(), told: z.number()
})
type Kept = { id: string; conversationId: string; stageId: string; runId: string | null; state: UserQuestionState; askedAt: number; told: number }
type QuestionRow = Kept & { kind: 'question'; asked: UserQuestionsInput; answers: Record<string, string[]> | null }
type ProposalRow = Kept & { kind: 'proposal'; card: ReturnType<Proposals['card']>; proposal: Proposal; outcome: ProposalOutcome | null }
type Row = QuestionRow | ProposalRow
const Card = z.object({ question: ChatQuestion, context: z.string() })
const COLUMNS = 'id, conversation_id AS conversationId, stage_id AS stageId, run_id AS runId, asked, state, answers, proposal, outcome, asked_at AS askedAt, told'

function readRow(raw: unknown): Row[] {
  const { asked, answers, proposal, outcome, ...kept } = Row.parse(raw)
  if (proposal === null) {
    return [{ ...kept, kind: 'question', asked: UserQuestionsInput.parse(JSON.parse(asked)), answers: answers === null ? null : z.record(z.string(), z.array(z.string())).parse(JSON.parse(answers)) }]
  }
  // One another version of Antumi kept in words this one does not know is left alone, never half read.
  const known = Proposal.safeParse(JSON.parse(proposal))
  return known.success ? [{ ...kept, kind: 'proposal', card: Card.parse(JSON.parse(asked)), proposal: known.data, outcome: outcome === null ? null : ProposalOutcome.parse(JSON.parse(outcome)) }] : []
}

type Said = { answers?: Record<string, string[]> | null; outcome?: ProposalOutcome | null }
const requestIdOf = (row: Row) => row.kind === 'proposal' ? proposalRequestId(row.id) : userQuestionRequestId(row.id)
const itemOf = (row: Row) => row.kind === 'proposal' ? proposalItem(row) : userQuestionItem(row)
const titleOf = (row: Row) => (row.kind === 'proposal' ? row.card.question : row.asked.questions[0])?.question ?? ''

export type UserQuestionDeps = {
  chats: Pick<ConversationService, 'get' | 'mayAskUser' | 'askingIn' | 'placeQuestion' | 'questionChanged' | 'send' | 'turnOver' | 'capacityAvailable' | 'sourceDeliveryReceipt'>
  // Has the conversation's agent running for the answer, its task back at work where it has one.
  ready(conversation: Conversation): Promise<unknown>
  // Why the answer could not go on with the conversation (its task is over), thrown.
  checkAnswer?(conversation: Conversation): void
  // The routine's run a turn belongs to.
  runOf?(conversationId: string, ref: string | null): string | null
  // Whether a routine's run waits on an answer changed.
  runChanged?(runId: string): void
  // What agents may propose the user make; none where left out.
  proposals?: Pick<Proposals, 'kinds' | 'check' | 'card' | 'make'>
}

const messageOf = (row: Row) => row.kind === 'question' ? userAnswerMessage(row.asked, row.answers ?? {}) : row.outcome ? proposalReply(row.proposal, row.outcome) : ''

const RETRY_DELAYS = [2_000, 10_000, 30_000] as const
// Refused for now: looked at again when the conversation changes, or after a while.
const WAIT_FOR_CHANGE = new Set(['chat-busy', 'chat-starting', 'provider-route-busy', 'conversation-running', 'agent-capacity', 'run-in-progress', 'core-stopping'])

// The questions agents leave for the user (ask_user), and what they propose the user make
// (antumi_propose): a conversation holds one question and a few proposals at a time. The database holds them and the chat shows a
// card for each, so one stays open and can be answered with its agent gone and core restarted. An
// answer goes as one message, after the turn under way, starting the agent where it has stopped.
export class UserQuestions {
  private readonly db: DatabaseSync
  // What is open in each conversation, the question before the proposals, each oldest first.
  private readonly asking = new Map<string, Row[]>()
  // Answers still to reach their agent, by question.
  private readonly undelivered = new Map<string, Row>()
  // Those settled before core stopped, which may have been before their cards said so.
  private readonly unshown = new Set<string>()
  private readonly retries = new Map<string, { failures: number; at: number }>()
  private chain: Promise<void> = Promise.resolve()
  private scheduled = false
  private closed = false
  private wake: { at: number; timer: ReturnType<typeof setTimeout> } | null = null

  constructor(file: string, private readonly deps: UserQuestionDeps, private readonly now: () => number = Date.now) {
    this.db = openDatabase(file, { foreignKeys: true })
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
    for (const row of this.rows("WHERE state = 'open' OR (state = 'answered' AND told = 0) ORDER BY rowid")) {
      if (row.state === 'open') this.keepOpen(row)
      else {
        this.undelivered.set(row.id, row)
        this.unshown.add(row.id)
      }
    }
  }

  private rows(where: string, ...values: (string | number)[]): Row[] {
    return this.db.prepare(`SELECT ${COLUMNS} FROM user_questions ${where}`).all(...values).flatMap(readRow)
  }

  private openIn(conversationId: string): Row[] { return this.asking.get(conversationId) ?? [] }
  private openQuestion(conversationId: string): Row | undefined { return this.openIn(conversationId).find((row) => row.kind === 'question') }
  private keepOpen(row: Row): void {
    const others = this.openIn(row.conversationId)
    this.asking.set(row.conversationId, row.kind === 'question' ? [row, ...others] : [...others, row])
  }

  // What the conversation's lists show it asks, or null.
  request(conversationId: string): ConversationRequest | null {
    const open = this.openIn(conversationId)
    const first = open[0]
    return first ? { requestId: requestIdOf(first), kind: 'question', tool: null, title: titleOf(first), decisions: [], open: open.length, async: true } : null
  }

  isOpen(conversationId: string, requestId: string): boolean {
    return this.openIn(conversationId).some((row) => requestIdOf(row) === requestId)
  }

  // Whether a question is open: a proposal holds none of the conversation's work up.
  asks(conversationId: string): boolean {
    return this.openQuestion(conversationId) !== undefined
  }

  // The cards of what is open, as the chat has them.
  cards(conversationId: string): Extract<ChatItem, { kind: 'question' }>[] {
    return this.openIn(conversationId).map(itemOf)
  }

  // proposals false: questions alone.
  runAsks(runId: string, proposals = true): boolean {
    return [...this.asking.values()].some((open) => open.some((row) => row.runId === runId && (proposals || row.kind === 'question')))
  }

  // What the user said to the questions a routine's run left, by the message each goes as: an answer,
  // or what they wrote instead. What came of a proposal is no part of the run's work. delivered: it left core for the agent.
  followUps(runId: string): { ref: string; delivered: boolean }[] {
    return this.db.prepare("SELECT id, state, reply_ref AS ref, told FROM user_questions WHERE run_id = ? AND proposal IS NULL AND (state = 'answered' OR reply_ref IS NOT NULL)").all(runId)
      .map((row) => row.state === 'answered' ? { ref: `${QUESTION_REPLY_PREFIX}${String(row.id)}`, delivered: row.told === 1 } : { ref: String(row.ref), delivered: true })
  }

  // The routine's run whose question the message answers.
  runAnswered(ref: string): string | null {
    const id = ref.startsWith(QUESTION_REPLY_PREFIX) ? ref.slice(QUESTION_REPLY_PREFIX.length) : null
    const row = this.db.prepare('SELECT run_id AS runId FROM user_questions WHERE id = ? OR reply_ref = ?').get(id, ref)
    return typeof row?.runId === 'string' ? row.runId : null
  }

  // Whether an answer is on its way to the conversation, its agent about to go on with it.
  delivering(conversationId: string): boolean {
    return [...this.undelivered.values()].some((row) => row.conversationId === conversationId && this.retries.get(row.id)?.at !== Infinity)
  }

  ask(conversationId: string, input: UserQuestionsInput): { replaced: boolean } {
    if (!this.deps.chats.mayAskUser(conversationId)) throw new Rejection('ask-user-unavailable', '这个会话不能给用户留问题')
    const at = this.deps.chats.askingIn(conversationId)
    if (!at) throw new Rejection('chat-not-running', '会话没有在运行')
    const previous = this.openQuestion(conversationId)
    const row: QuestionRow = {
      kind: 'question', id: randomUUID(), conversationId, stageId: at.stageId, runId: this.deps.runOf?.(conversationId, at.ref) ?? null,
      asked: UserQuestionsInput.parse(input), state: 'open', answers: null, askedAt: this.now(), told: 0
    }
    if (previous) this.settle(previous, 'superseded', {}, false)
    this.db.prepare('INSERT INTO user_questions (id, conversation_id, stage_id, run_id, asked, asked_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, conversationId, row.stageId, row.runId, JSON.stringify(row.asked), row.askedAt)
    this.keepOpen(row)
    this.show(row)
    return { replaced: previous !== undefined }
  }

  proposalKinds(): ProposalKind[] {
    return this.deps.proposals?.kinds() ?? []
  }

  // Leaves the user a proposal, looked over as a save now would be; nothing is made here. The groups
  // of tools are not asked again: the agent has the tool because they were off as it started.
  propose(conversationId: string, given: Proposal): { replaced: boolean } {
    const { proposals } = this.deps
    if (!proposals || !this.deps.chats.mayAskUser(conversationId)) throw new Rejection('propose-unavailable', '这个会话不能给用户提议')
    const at = this.deps.chats.askingIn(conversationId)
    if (!at) throw new Rejection('chat-not-running', '会话没有在运行')
    const proposal = Proposal.parse(given)
    const open = this.openIn(conversationId).filter((row) => row.kind === 'proposal')
    const same = open.find((row) => row.proposal.kind === proposal.kind && proposalName(row.proposal).toLocaleLowerCase() === proposalName(proposal).toLocaleLowerCase())
    if (!same && open.length >= MAX_OPEN_PROPOSALS) throw new Rejection('too-many-proposals', `已经有 ${open.length} 个提议等用户处理，等他处理了再提`)
    proposals.check(proposal)
    const row: ProposalRow = {
      kind: 'proposal', id: randomUUID(), conversationId, stageId: at.stageId, runId: this.deps.runOf?.(conversationId, at.ref) ?? null,
      card: proposals.card(proposal), proposal, state: 'open', outcome: null, askedAt: this.now(), told: 0
    }
    if (same) this.settle(same, 'superseded', {}, false)
    this.db.prepare('INSERT INTO user_questions (id, conversation_id, stage_id, run_id, asked, proposal, asked_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, conversationId, row.stageId, row.runId, JSON.stringify(row.card), JSON.stringify(row.proposal), row.askedAt)
    this.keepOpen(row)
    this.show(row)
    return { replaced: same !== undefined }
  }

  private find(conversationId: string, requestId: string): Row {
    const row = this.rows('WHERE conversation_id = ?', conversationId).find((each) => requestIdOf(each) === requestId)
    if (!row) throw new Rejection('chat-request-gone', '这个问题已经不在了')
    return row
  }

  // Refused where no answer could go on with the conversation.
  private checkAnswerable(conversationId: string): void {
    const conversation = this.deps.chats.get(conversationId)
    if (conversation.archivedAt != null) throw new Rejection('conversation-archived', 'take the conversation out of the archive first')
    this.deps.checkAnswer?.(conversation)
  }

  // The user's answer from a card, wherever it is shown. One already settled is left as it is.
  respond(conversationId: string, requestId: string, answer: ChatAnswer): void {
    const row = this.find(conversationId, requestId)
    if (row.state !== 'open') {
      // Core may have stopped between settling it and closing its card.
      this.show(row)
      return
    }
    if (answer.decision === 'deny') return this.settle(row, 'dismissed')
    if (row.kind === 'proposal') return this.respondToProposal(row, answer)
    const answers = Object.fromEntries(Object.entries(answer.answers ?? {}).map(([id, said]) => [id, said.map((each) => each.trim()).filter(Boolean)]))
    if (!Object.values(answers).some((said) => said.length > 0)) throw new Rejection('invalid-params', '还没有回答')
    this.checkAnswerable(conversationId)
    this.settle(row, 'answered', { answers })
    this.tick()
  }

  // Made from what is kept, which is what the card showed. All at once, so a second click finds it settled.
  private respondToProposal(row: ProposalRow, answer: ChatAnswer): void {
    const choice = proposalChoice(answer.answers ?? {})
    if (choice === null) throw new Rejection('invalid-params', '还没有回答')
    if (choice === 'decline') return this.settle(row, 'dismissed')
    this.checkAnswerable(row.conversationId)
    if (choice !== 'create') this.settle(row, 'answered', { outcome: { kind: 'said', text: choice.said } })
    else {
      if (!answer.shownInFull) throw new Rejection('proposal-not-shown', '这里看不到全部内容，没有创建。请在电脑上的 Antumi 里看过全部内容后再点创建')
      try {
        this.make(row, row.proposal)
      } catch (error) {
        if (!(error instanceof Rejection)) throw error
        this.settle(row, 'answered', { outcome: { kind: 'failed', code: error.reason, reason: error.message } })
      }
    }
    this.tick()
  }

  // Makes it and settles the proposal in one transaction, so core stopping at any point leaves
  // neither to be made again nor made with its proposal still open.
  private make(row: ProposalRow, what: Proposal | EditedProposal, edited = false): Made {
    if (!this.deps.proposals) throw new Rejection('propose-unavailable', '现在不能创建')
    const outcomeOf = (id: string): ProposalOutcome => ({ kind: 'created', id, name: what.kind === 'agent' ? what.fields.name.trim() : what.fields.title.trim(), ...(edited ? { edited } : {}) })
    const made = this.deps.proposals.make(what, (db, id) => {
      if (!this.record(db, row.id, 'answered', { outcome: outcomeOf(id) })) throw new Rejection('chat-request-gone', '这个提议已经处理过了')
    })
    this.settled(row, 'answered', { outcome: outcomeOf(made.kind === 'agent' ? made.profile.id : made.routine.id) })
    return made
  }

  // The user made it as they edited it. Refused, it stays open, for them to put right.
  acceptProposal(conversationId: string, requestId: string, edited: EditedProposal): Made {
    const row = this.find(conversationId, requestId)
    if (row.state !== 'open' || row.kind !== 'proposal') throw new Rejection('chat-request-gone', '这个提议已经处理过了')
    if (row.proposal.kind !== edited.kind || !this.deps.proposals) throw new Rejection('invalid-params', '和提议的不是一种东西')
    this.checkAnswerable(conversationId)
    const made = this.make(row, edited, true)
    this.tick()
    return made
  }

  // The user wrote something of their own in the conversation instead, as the message ref. A
  // proposal stays: it asked them nothing the message could be an answer to.
  passOver(conversationId: string, ref: string | null = null): void {
    const row = this.openQuestion(conversationId)
    if (!row) return
    this.db.prepare('UPDATE user_questions SET reply_ref = ? WHERE id = ?').run(ref, row.id)
    this.settle(row, 'passed')
  }

  // What they were left for is over.
  close(conversationId: string): void {
    for (const row of this.openIn(conversationId)) this.settle(row, 'closed')
  }

  // The user took the chat back to before them, their cards with it.
  takenBack(conversationId: string, stageId: string, at: number): void {
    for (const row of this.openIn(conversationId)) if (row.kind === 'proposal' && row.stageId === stageId && row.askedAt >= at) this.settle(row, 'closed')
  }

  // The questions put aside and the proposals turned down that the agent has not been told of.
  dismissed(conversationId: string): { note: string; told(): void } | null {
    const rows = this.rows("WHERE conversation_id = ? AND state = 'dismissed' AND told = 0 ORDER BY rowid", conversationId)
    if (rows.length === 0) return null
    const asked = rows.flatMap((row) => row.kind === 'question' ? [row.asked] : [])
    const proposed = rows.flatMap((row) => row.kind === 'proposal' ? [row.proposal] : [])
    return {
      note: (asked.length ? dismissedQuestionNote(asked) : '') + (proposed.length ? declinedProposalNote(proposed) : ''),
      told: () => rows.forEach((row) => this.markTold(row.id))
    }
  }

  forget(conversationId: string): void {
    this.asking.delete(conversationId)
    for (const row of [...this.undelivered.values()]) if (row.conversationId === conversationId) this.drop(row)
  }

  tick(): void {
    if (this.closed || this.scheduled || this.undelivered.size === 0) return
    this.scheduled = true
    this.chain = this.chain.then(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve))
      this.scheduled = false
      for (const row of [...this.undelivered.values()]) {
        if (this.closed) return
        await this.deliver(row)
      }
    }).catch((error: unknown) => console.error('[antumi-core] delivering an answer failed', error))
  }

  async stop(): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.wake?.timer)
    await this.chain
    this.db.close()
  }

  // False where it was settled before.
  private record(db: DatabaseSync, id: string, state: UserQuestionState, { answers, outcome }: Said): boolean {
    return db.prepare("UPDATE user_questions SET state = ?, answers = ?, outcome = ?, settled_at = ? WHERE id = ? AND state = 'open'")
      .run(state, answers ? JSON.stringify(answers) : null, outcome ? JSON.stringify(outcome) : null, this.now(), id).changes !== 0
  }

  private settle(row: Row, state: UserQuestionState, said: Said = {}, announce = true): void {
    if (this.record(this.db, row.id, state, said)) this.settled(row, state, said, announce)
  }

  // Follows what the database now says, here and in the chat.
  private settled(row: Row, state: UserQuestionState, { answers = null, outcome = null }: Said, announce = true): void {
    const settled: Row = row.kind === 'question' ? { ...row, state, answers } : { ...row, state, outcome }
    const open = this.openIn(row.conversationId).filter((each) => each.id !== row.id)
    if (open.length) this.asking.set(row.conversationId, open)
    else this.asking.delete(row.conversationId)
    if (state === 'answered') this.undelivered.set(row.id, settled)
    this.show(settled, announce)
  }

  private show(row: Row, announce = true): void {
    this.deps.chats.placeQuestion(row.conversationId, itemOf(row))
    if (!announce) return
    this.deps.chats.questionChanged(row.conversationId)
    if (row.runId) this.deps.runChanged?.(row.runId)
  }

  private markTold(id: string): void {
    this.db.prepare('UPDATE user_questions SET told = 1 WHERE id = ?').run(id)
  }

  private drop(row: Row): void {
    this.undelivered.delete(row.id)
    this.retries.delete(row.id)
  }

  private wakeAt(at: number): void {
    if (this.closed || (this.wake && this.wake.at <= at)) return
    clearTimeout(this.wake?.timer)
    const timer = setTimeout(() => { this.wake = null; this.tick() }, Math.max(0, at - this.now()))
    timer.unref()
    this.wake = { at, timer }
  }

  private async deliver(row: Row): Promise<void> {
    const { chats } = this.deps
    const id = row.conversationId
    const ref = QUESTION_REPLY_PREFIX + row.id
    const reached = () => {
      const state = chats.sourceDeliveryReceipt(id, ref, 'queued')?.state
      return state === undefined || state === 'failed' ? 'no' as const : state === 'queued' || state === 'held' ? 'waits' as const : 'yes' as const
    }
    const done = () => {
      this.markTold(row.id)
      this.drop(row)
      chats.questionChanged(id)
    }
    try {
      let conversation: Conversation
      try { conversation = chats.get(id) } catch (error) {
        if (!(error instanceof Rejection && error.reason === 'conversation-not-found')) throw error
        return this.drop(row)
      }
      if (this.unshown.delete(row.id)) this.show(row, false)
      if (conversation.archivedAt != null || midTurn(conversation, (each) => chats.turnOver(each))) return
      const retry = this.retries.get(row.id)
      // One given up on goes once something else has its agent running.
      if (retry && retry.at > this.now() && !(retry.at === Infinity && conversation.sessionId)) {
        if (retry.at !== Infinity) this.wakeAt(retry.at)
        return
      }
      // Ticked again when a place comes free.
      if (!chats.capacityAvailable(conversation.agent, id)) return
      // Read last, being the stages' logs. Uncertain counts as there: sent twice, the agent might
      // carry it out twice.
      const before = reached()
      if (before === 'yes') return done()
      if (before === 'waits' && conversation.sessionId) return
      await this.deps.ready(conversation)
      await chats.send(id, messageOf(row), [], true, false, ref, undefined, true)
      if (reached() === 'yes') done()
    } catch (error) {
      const failures = this.retries.get(row.id)?.failures ?? 0
      if (error instanceof Rejection && WAIT_FOR_CHANGE.has(error.reason)) {
        this.retries.set(row.id, { failures, at: this.now() + RETRY_DELAYS[0] })
        this.wakeAt(this.now() + RETRY_DELAYS[0])
        return
      }
      const delay = RETRY_DELAYS[failures]
      const at = delay === undefined ? Infinity : this.now() + delay
      this.retries.set(row.id, { failures: failures + 1, at })
      if (delay !== undefined) this.wakeAt(at)
      console.error('[antumi-core] delivering an answer failed', id, error)
    }
  }
}
