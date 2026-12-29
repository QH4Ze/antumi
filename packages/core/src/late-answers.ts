import type { ChatDecision } from '@antumi/protocol'

// How long an answer given after the wait stays good for the agent's next try.
const LATE_ANSWER_MS = 10 * 60_000

// Asks the user about something an agent is doing in a tool call, which cannot hang for as long as
// they may take: past the wait the agent is told to try again, and its next try joins the question,
// open or answered.
export class LateAnswers {
  // What the user allowed for the rest of core's run.
  private readonly allowed = new Set<string>()
  // What was asked and not yet taken.
  private readonly asked = new Map<string, Promise<ChatDecision>>()

  constructor(private readonly waitMs: number, private readonly lateMs = LATE_ANSWER_MS) {}

  // grant: what a yes for the conversation covers. key: what a yes for this once does.
  async settle(grant: string, key: string, ask: () => Promise<ChatDecision>): Promise<'allowed' | 'denied' | 'awaiting'> {
    if (this.allowed.has(grant)) return 'allowed'
    const answer = this.asked.get(key) ?? this.put(grant, key, ask)
    let timer: NodeJS.Timeout | undefined
    const decision = await Promise.race([answer, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), this.waitMs) })])
    clearTimeout(timer)
    if (decision === null) return 'awaiting'
    if (decision === 'allowForSession') {
      this.allowed.add(grant)
      return 'allowed'
    }
    const taken = this.forget(key, answer)
    if (decision === 'deny') return 'denied'
    // Once is one time: of two that waited on the same question, the second asks again.
    return taken ? 'allowed' : this.settle(grant, key, ask)
  }

  private forget(key: string, answer: Promise<ChatDecision>): boolean {
    return this.asked.get(key) === answer && this.asked.delete(key)
  }

  private put(grant: string, key: string, ask: () => Promise<ChatDecision>): Promise<ChatDecision> {
    const answer = Promise.resolve().then(ask).catch((): ChatDecision => {
      // Withdrawn, as when the user stops the turn: no answer of theirs, so the next try asks again.
      this.asked.delete(key)
      return 'deny'
    })
    this.asked.set(key, answer)
    void answer.then((decision) => {
      if (decision === 'allowForSession') this.allowed.add(grant)
      setTimeout(() => this.forget(key, answer), this.lateMs).unref()
    })
    return answer
  }
}
