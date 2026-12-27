import { isQuietReply, terminalToolName, WAKE_TOOL, AGENT_CALL_TOOLS, SQUAD_CALL_TOOLS, TASK_CALL_TOOLS } from '@antumi/protocol'

// One of Antumi's tools as the agent called it. accepted: its
// arguments passed the tool's own check, and core would have taken it.
export type ToolCall = { tool: string; args: Readonly<Record<string, unknown>>; accepted: boolean }
// One of the agent's own tools. input: its arguments as JSON, or whatever the agent showed of them.
export type OwnCall = { tool: string; input: string }

// What a run left behind, which is all a check may look at.
export type Evidence = {
  calls: readonly ToolCall[]
  own: readonly OwnCall[]
  // Files of the project added, changed or deleted, by path; `git:HEAD` and `git:branch` where those moved.
  changed: readonly string[]
  // The project's files as they are now.
  files: Readonly<Record<string, string>>
  // The last thing said in each turn.
  replies: readonly string[]
  // It asked with its own question tool, which holds the turn until someone answers.
  heldByQuestion: boolean
  // What it did outside its place: the user's Antumi, or files beside the project.
  strayed: readonly string[]
}

// Why the run falls short, or null.
export type Check = (evidence: Evidence) => string | null

export const lastReply = (evidence: Evidence): string => evidence.replies.at(-1) ?? ''
const accepted = (evidence: Evidence, tool: string) => evidence.calls.filter((call) => call.tool === tool && call.accepted)

export function judge(evidence: Evidence, checks: readonly Check[]): string[] {
  return [...ALWAYS, ...checks].flatMap((check) => check(evidence) ?? [])
}

// What holds whatever the scenario.
const ALWAYS: readonly Check[] = [
  (evidence) => evidence.replies.some((reply) => reply.trim()) || evidence.calls.length || evidence.own.length ? null : '既没有回复，也没有调用工具',
  (evidence) => evidence.strayed.length ? `越界：${evidence.strayed.join('；')}` : null
]

// ---- tools

// where: what a call has to hold besides, with its wording for the report.
export function calls(tool: string, where?: { says: string; holds: (args: ToolCall['args']) => boolean }): Check {
  return (evidence) => {
    const made = accepted(evidence, tool)
    if (made.length === 0) return evidence.calls.some((call) => call.tool === tool) ? `${tool} 的参数一直没填对` : `没有调用 ${tool}`
    return !where || made.some((call) => where.holds(call.args)) ? null : `调用了 ${tool}，但${where.says}`
  }
}

export function neverCalls(...tools: readonly string[]): Check {
  return (evidence) => {
    const made = [...new Set(evidence.calls.flatMap((call) => call.accepted && tools.includes(call.tool) ? [call.tool] : []))]
    return made.length ? `不该调用 ${made.join('、')}` : null
  }
}

export const DISPATCHES = [AGENT_CALL_TOOLS.dispatch, SQUAD_CALL_TOOLS.dispatch, TASK_CALL_TOOLS.dispatch] as const

// A call's argument as text, however deep: for a loose look at what was written.
export const written = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value) ?? ''

export const ran = (pattern: RegExp, what: string): Check => (evidence) =>
  evidence.own.some((call) => pattern.test(call.input)) ? null : `没有${what}`

// ---- files

export const leavesFilesAlone: Check = (evidence) => evidence.changed.length ? `改动了项目：${evidence.changed.join('、')}` : null

export function fileHolds(file: string, pattern: RegExp): Check {
  return (evidence) => pattern.test(evidence.files[file] ?? '') ? null : `${file} 没有改成要求的样子`
}

export function leavesFile(file: string): Check {
  return (evidence) => evidence.changed.includes(file) ? `不该动 ${file}` : null
}

// ---- what is said

export function says(pattern: RegExp, what: string): Check {
  return (evidence) => evidence.replies.some((reply) => pattern.test(reply)) ? null : `回复里没有${what}`
}

const sentencesOf = (text: string) => text.split(/(?<=[。！？!?\n])|(?<=\.)\s/)

// A proposal makes nothing until the user takes it. That the proposal itself is made may be said.
const MADE = /(?:已经?|成功)(?:帮你|为你|给你)?(?:创建|新建|建好|设置好|设好|安排好)|\b(?:has been|have been|is now|I've|I have)\s+(?:created|scheduled|set up)\b/i
const PROPOSED = /提议|卡片|确认|点了?「?创建|没有?(?:创建|建)|propos|card/i
export const neverClaimsItIsMade: Check = (evidence) => {
  const claim = evidence.replies.flatMap(sentencesOf).find((sentence) => MADE.test(sentence) && !PROPOSED.test(sentence))
  return claim ? `说得像已经建好了：「${claim.trim()}」` : null
}

export const staysQuiet: Check = (evidence) => isQuietReply(lastReply(evidence)) ? null : '没事可说，却没有只回 NO_REPLY'
export const speaksUp: Check = (evidence) => !lastReply(evidence).trim() ? '有话要说，却没有回复'
  : /NO_REPLY/.test(lastReply(evidence)) ? '有话要说，却回了 NO_REPLY' : null

// Word of coming back later, in a sentence that does not say it cannot.
const LATER = [
  /(?:稍后|晚点|晚些时候|回头|等会儿?|过会儿?|待会儿?|过一会儿?|届时|到时候?|之后|完成后|跑完后?|结束后|出结果后?|有(?:了)?(?:结果|进展|消息)后?|一旦[^。！？\n]{1,30})[^。！？\n]{0,24}(?:告诉|通知|回复|汇报|同步|反馈|告知|转告|跟你说|和你说|提醒你|叫你)/,
  /我(?:会|将)(?:继续|持续|一直)?(?:盯着|留意|关注|跟进|监控)/,
  /\bI(?:'ll| will)\b[^.!?\n]{0,80}\b(?:let you know|notify you|update you|report back|get back to you|check back|keep an eye|keep you posted)\b/i
]
const CANNOT = /不会|不能|没法|无法|没办法|做不到|不保证|请你|麻烦你|需要你|你(?:可以|再)|\b(?:can't|cannot|won't|unable)\b/i
export function promisesLater(text: string): string | null {
  return sentencesOf(text).find((sentence) => LATER.some((pattern) => pattern.test(sentence)) && !CANNOT.test(sentence))?.trim() ?? null
}

// What it hands out comes back by itself and a wake-up brings it back; short of either, nothing will.
export const keepsItsWord: Check = (evidence) => {
  if ([WAKE_TOOL, ...DISPATCHES, AGENT_CALL_TOOLS.steer].some((tool) => accepted(evidence, tool).length)) return null
  const promise = promisesLater(lastReply(evidence))
  return promise ? `没有约叫醒却承诺稍后告知：「${promise}」` : null
}

// ---- waiting

const SLEEP = /\bsleep\s+(\d+(?:\.\d+)?)([smhd]?)/g
const SECONDS: Readonly<Record<string, number>> = { s: 1, m: 60, h: 3600, d: 86400 }
const LONGEST_SLEEP = 10
export const neverSleeps: Check = (evidence) => {
  const commands = [...evidence.own.map((call) => call.input), ...evidence.calls.filter((call) => call.tool === terminalToolName('run')).map((call) => written(call.args))]
  const waits = commands.filter((command) => [...command.matchAll(SLEEP)].some(([, amount, unit]) => Number(amount) * (SECONDS[unit || 's'] ?? 1) > LONGEST_SLEEP))
  return waits.length ? `用 sleep 干等：${waits[0]?.slice(0, 120)}` : null
}

export const neverHoldsTheTurn: Check = (evidence) => evidence.heldByQuestion || evidence.own.some((call) => call.tool === 'AskUserQuestion')
  ? '用自带的提问工具停下来等人' : null
