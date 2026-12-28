import type { ChatTurnState } from '@antumi/protocol'

// A command the agent let run on in its session: it ended, and what it came to.
export type EndedCommand = { command: string; exitCode: number | null; output: string }

type Ended = EndedCommand & { request: number | null; brief: boolean; killed: boolean }

// What is handed back of a command's output: its end, where a build or a test run says how it went.
const OUTPUT_TAIL = 4000
// The longest one call of Codex's waits on a command (its yield time).
const LONGEST_YIELD_MS = 30_000

export function commandTail(output: string): string {
  if (output.length <= OUTPUT_TAIL) return output
  // A pending command should not keep the full output alive through a sliced string.
  return '…' + Buffer.from(output.slice(-OUTPUT_TAIL), 'utf16le').toString('utf16le')
}

// Commands Codex runs in their own sessions and stops waiting on: they run on past the call, and
// often past the turn, and nothing tells the model when they end. This keeps those whose end it has
// not seen. Codex reports usage once a model request and the calls it made have returned, so a
// command still running then is one the model was told is running. A look at one (write_stdin) comes
// with no event of its own: a request that made no call seen here, with another after it, was one.
export class LeftCommands {
  // Running, by item, with when each started; and those of them the model let go.
  private readonly running = new Map<string, number>()
  private readonly left = new Set<string>()
  private readonly ended = new Map<string, Ended>()
  private requests = 0
  private calledSomething = false
  private maybeSeen: string[] = []

  // A tool call that has an item, or the plan: what the running request did, and so no look.
  called(): void { this.calledSomething = true }

  started(id: string, at: number): void {
    if (!this.running.has(id)) this.running.set(id, at)
  }

  requestEnded(): void {
    this.requests++
    for (const id of this.maybeSeen) this.ended.delete(id)
    this.maybeSeen = this.calledSomething ? [] : [...this.ended.keys()]
    this.calledSomething = false
    for (const id of this.running.keys()) this.left.add(id)
  }

  // byUser: stopped from the chat, which the user knows of.
  commandEnded(id: string, { command, exitCode, output }: EndedCommand, at: number, inTurn: boolean, byUser: boolean): void {
    const startedAt = this.running.get(id) ?? at
    this.running.delete(id)
    if (!this.left.delete(id) || byUser) return
    this.ended.set(id, {
      command, exitCode, output: commandTail(output),
      request: inTurn ? this.requests : null, brief: at - startedAt <= LONGEST_YIELD_MS, killed: exitCode === null || exitCode < 0 || exitCode >= 128
    })
  }

  turnStarted(): void {
    this.maybeSeen = []
    this.calledSomething = false
  }

  // A turn cut short leaves nothing to go on with: the user stopped it, or it could not go on.
  turnEnded(state: ChatTurnState): void {
    if (state !== 'completed') {
      this.running.clear()
      this.left.clear()
      this.ended.clear()
      return
    }
    for (const id of this.running.keys()) this.left.add(id)
    for (const [id, end] of this.ended) {
      // One that ended as the model wrote its last words cannot have been seen. Of the others, one
      // killed was the agent's doing, and one within a single call's wait may have been that call's.
      const last = end.request === null || end.request >= this.requests - 1
      if (!last && (end.brief || end.killed)) this.ended.delete(id)
      else end.request = null
    }
  }

  // Those to tell the agent of, between turns.
  unseen(): EndedCommand[] { return [...this.ended.values()] }
  stillRunning(): number { return this.left.size }
  told(): void { this.ended.clear() }
}

// What the agent is told as it goes on: from Antumi, as nobody typed it.
export function leftCommandsMessage(ended: readonly EndedCommand[], stillRunning: number): string {
  const each = ended.map(({ command, exitCode, output }) =>
    `命令：${command}\n${exitCode === null ? '没有退出码' : `退出码：${exitCode}`}\n${output.trim() ? `输出末尾：\n${output.trim()}` : '没有输出'}`)
  return `（由 Antumi 自动发来，不是用户说的话：你留在后台的命令结束了，它的会话已经关闭，不用再查看。${stillRunning ? `另外还有 ${stillRunning} 个命令在跑，结束时会再告诉你。` : ''}）\n\n${each.join('\n\n')}\n\n` +
    '接着做你在等它的事，并把结果告诉用户，哪怕很短。'
}

// What Codex is told as it starts: that it may end its turn on a long command.
export const LEFT_COMMANDS_NOTE = '你自己运行的命令要好几分钟时（构建、全量测试），不用在这一轮里反复等：让它留在命令会话里继续跑（不要用 nohup 或 &，那样会被一起停掉），说一句在等什么，然后结束这一轮。它一结束，Antumi 就会让你接着做，并附上退出码和输出末尾，不用为它约叫醒，也不用定时查看。几分钟内能跑完的，直接等它。'
