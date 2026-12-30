import { withoutBranchSwitchNote } from './branch-switch'
import { withoutDelegationWritingNote } from './delegation-writing'
import { withoutWorkNote } from './handed-out-work'
import { withoutRoutineRunsNote } from './routine-run-note'
import { withoutUserQuestionNote } from './user-question'
import { withoutMemoryUpdateNote } from './memory-update'
import { parseScheduledRun, type ScheduledRunMessage } from './scheduled-run-note'

// A saved agent's home conversation goes on in the session it has while the user edits the agent,
// and a session taken up again may keep the instructions it began with (Claude Code restores the
// system prompt it first had). So the first message after an edit says who the agent is now and
// what it works by, in the message itself; clients show the message without that. It says plainly
// it is Antumi's own note: worded as the user's claim, a model may refuse it as a user trying to
// change its configuration (Codex did), or doubt it came from the user.
const PREFIX = '（Antumi 系统说明，不是用户说的话，不必提起：用户在 Antumi 的智能体设置里修改了你的配置。从这条消息起，'
const END = '\n（配置更新到此为止。）'
// How notes were worded before: messages already stored with them still come off.
const NOTES = [
  { prefix: PREFIX, end: END },
  { prefix: '（Antumi（运行你的应用）附上的配置更新，不是用户在对话里说的话：用户在 Antumi 的智能体设置里修改了你的配置。从这条消息起，', end: END },
  { prefix: '（用户修改了你的配置。从这条消息起，', end: '\n（配置说明到此为止。）' }
]

// role: what it is told anew of how it works, where that changed (coming to coordinate, or no longer).
export function agentUpdateMessage(agent: { name: string; instructions?: string | null; role?: string | null }, text: string): string {
  const instructions = agent.instructions?.trim()
  const now = instructions
    ? `你是「${agent.name}」，按下面的工作指令工作，之前收到的工作指令作废：\n${instructions}`
    : `你是「${agent.name}」，之前收到的工作指令作废，现在没有另外的工作指令。`
  return `${PREFIX}${now}${agent.role ? `\n\n${agent.role}` : ''}${END}\n\n${text}`
}

function noteOf(text: string): { prefix: string; end: string } | null {
  const trimmed = text.trimStart()
  return NOTES.find(({ prefix, end }) => trimmed.startsWith(prefix) && trimmed.includes(end, prefix.length)) ?? null
}

export function hasAgentUpdateNote(text: string): boolean {
  return noteOf(text) !== null
}

// What was sent after such a note; any other message whole.
export function withoutAgentUpdateNote(text: string): string {
  const note = noteOf(text)
  if (!note) return text
  const trimmed = text.trimStart()
  return trimmed.slice(trimmed.indexOf(note.end, note.prefix.length) + note.end.length).trimStart()
}

// A home whose agent's session takes no newer instructions goes on in a new session once the agent
// was edited (renewForInstructions in core), as any does on another model provider: its first message says why, and where the conversation
// so far was handed over, in front of what was sent, so it takes one turn and the chat shows only
// what was sent.
// Which of the two the session is new for: its agent's name or instructions, or its model provider.
export type RenewalReason = 'agent' | 'provider'
const renewedPrefix = (change: string) => `（Antumi 系统说明，不是用户说的话，不必回复或提起：用户在 Antumi 的智能体设置里${change}，所以这条会话换了新的会话接着聊。之前的对话在移交文件 `
const RENEWED_PREFIXES: Readonly<Record<RenewalReason, string>> = {
  agent: renewedPrefix('修改了你的名字或工作指令'),
  provider: renewedPrefix('更换了模型服务商')
}
const RENEWED_END = '，先读它了解上下文；以你这次启动时收到的指令为准，移交记录里此前的名字和说法不再适用。下面是这次要处理的消息。）'
// How a renewal was said before, as the note of a handoff turn of its own (parseHandoffMessage
// takes it off).
export const RENEWED_HOME_NOTE = '（Antumi 附上的说明：用户在 Antumi 的智能体设置里修改了你的名字或工作指令，所以这条会话换了新的会话接着聊。以你这次启动时收到的指令为准，移交记录里此前的名字和说法不再适用。）'

export function renewedHomeMessage(handoffPath: string, text: string, reason: RenewalReason = 'agent'): string {
  return `${RENEWED_PREFIXES[reason]}${handoffPath}${RENEWED_END}\n\n${text}`
}

// Where such a note ends in the trimmed message; null for any other message.
function renewedNoteEnd(trimmed: string): number | null {
  const prefix = Object.values(RENEWED_PREFIXES).find((each) => trimmed.startsWith(each))
  if (prefix === undefined) return null
  const end = trimmed.indexOf(RENEWED_END, prefix.length)
  return end > prefix.length && !/[\r\n]/.test(trimmed.slice(prefix.length, end)) ? end + RENEWED_END.length : null
}

export function hasRenewedHomeNote(text: string): boolean {
  return renewedNoteEnd(text.trimStart()) !== null
}

// What was sent after such a note; any other message whole.
export function withoutRenewedHomeNote(text: string): string {
  const trimmed = text.trimStart()
  const end = renewedNoteEnd(trimmed)
  return end === null ? text : trimmed.slice(end).trimStart()
}

// The notes core puts before a message, each with what takes it off, outermost first. An answer's
// own note is the innermost; that of questions put aside comes first of all. One added here needs
// its cases in message-notes.cases.ts, by which the HarmonyOS app, which cannot run this, is held
// to take it off too.
const MESSAGE_NOTES = {
  settledQuestions: withoutUserQuestionNote,
  routineRuns: withoutRoutineRunsNote,
  handedOutWork: withoutWorkNote,
  memoryUpdate: withoutMemoryUpdateNote,
  delegationWriting: withoutDelegationWritingNote,
  agentUpdate: withoutAgentUpdateNote,
  renewedHome: withoutRenewedHomeNote,
  branchSwitch: withoutBranchSwitchNote,
  answer: withoutUserQuestionNote
} as const satisfies Record<string, (text: string) => string>
export type MessageNoteKind = keyof typeof MESSAGE_NOTES

function withoutAgentNotes(text: string): string {
  return Object.values(MESSAGE_NOTES).reduce((left, without) => without(left), text)
}

// A message as its sender wrote it, without the notes core put before it for its agent.
export function withoutMessageNotes(text: string): string {
  const said = withoutAgentNotes(text)
  return parseScheduledRun(said)?.text ?? said
}

// The scheduled run a message started, past the notes core put before it after.
export function scheduledRunIn(text: string): ScheduledRunMessage | null {
  return parseScheduledRun(withoutAgentNotes(text))
}
