import { QUIET_REPLY } from './quiet-reply'

// What a scheduled run is told first: it starts with nobody there to answer.
export const UNATTENDED_NOTE = '这是我预约的无人值守运行，现在没有人能回答你：不要停下来等我确认，直接做下去；做完后运行相关的检查和测试，总结做了什么、还有什么没做。遇到必须由我决定的问题，写清楚问题和你的建议后停下。'
// For a run of an agent the user holds to a mode that asks: what it asks waits for them.
export const UNATTENDED_WAITS_NOTE = '这是我预约的运行，我现在不一定在：需要我确认的操作照常提出，我回来后处理，不要为了绕开确认换一种做法；做完后运行相关的检查和测试，总结做了什么、还有什么没做。'
// For a wake-up the agent booked itself (wake_me), its own note after it.
export const WAKE_NOTE = '（这是你自己用 wake_me 约的叫醒，由 Antumi 按时发来，不是用户说的话。用户现在不一定在：需要他确认的操作照常提出，等他回来处理，不要为了绕开确认换一种做法。下面是你当时写给自己的。）'
// For a run asked to only look (a routine's 这次只读, a patrol): said after the note above, which it narrows.
export const LOOK_ONLY_NOTE = '这次只看不改：只阅读、检查和汇报，可以运行不改动项目的命令，不要修改、新建或删除文件，也不要提交或运行会写入项目的命令；需要改的写进总结，由我决定。'
// Ends a message nobody waits on the answer of (a routine's run, a wake-up): how to say there is
// nothing to say. Last and on its own, so a client from before it still knows the note at the start.
// What there is to say comes first: told only how to say nothing, an agent that had found what it
// was asked for often kept it to itself.
export const QUIET_RUN_NOTE = `（Antumi 附：上面要你告诉用户的，查到了就写在最后的回复里，哪怕很短。只有确实没有要告诉用户的，最后才只回 ${QUIET_REPLY}，不加别的字。）`
// A wake-up's own: it was booked for something the user waits to hear of.
export const QUIET_WAKE_NOTE = `（Antumi 附：要等的事有了结果，就把结果告诉用户，哪怕很短。只有还没有结果、也没有别的要告诉用户时，最后才只回 ${QUIET_REPLY}，不加别的字。）`
// How both ended before each had its own: read still, in the messages there are, never written.
export const EARLIER_QUIET_NOTE = `（Antumi 附：没有需要告诉用户的，最后只回 ${QUIET_REPLY}，不加别的字。）`

// A routine's run names the routine before the note, so a client can say which one sent it.
const ROUTINE_PREFIX = '（定时任务「'
const ROUTINE_END = '」）'
const NOTES = [UNATTENDED_NOTE, UNATTENDED_WAITS_NOTE, WAKE_NOTE]
const QUIET_NOTES = [QUIET_RUN_NOTE, QUIET_WAKE_NOTE, EARLIER_QUIET_NOTE]

// quiet: whether it may be answered with nothing to say.
export function scheduledRunMessage(note: string, text: string, routine?: string | null, quiet = false): string {
  const message = `${routine ? `${ROUTINE_PREFIX}${routine}${ROUTINE_END}` : ''}${note}\n\n${text}`.trim()
  return quiet ? `${message}\n\n${note.startsWith(WAKE_NOTE) ? QUIET_WAKE_NOTE : QUIET_RUN_NOTE}` : message
}

// routine: the routine's title, null for a run from before titles or of a one-off schedule.
// note: what the agent was told, for a client to show on demand. text: what the run asked.
// wake: a wake-up the agent booked itself.
export type ScheduledRunMessage = { routine: string | null; note: string; text: string; wake?: true }

export function parseScheduledRun(message: string): ScheduledRunMessage | null {
  const trimmed = message.trimStart()
  let routine: string | null = null
  let rest = trimmed
  if (trimmed.startsWith(ROUTINE_PREFIX)) {
    const end = NOTES.map((note) => trimmed.indexOf(`${ROUTINE_END}${note}`, ROUTINE_PREFIX.length)).filter((at) => at > ROUTINE_PREFIX.length)
    if (end.length === 0) return null
    const at = Math.min(...end)
    routine = trimmed.slice(ROUTINE_PREFIX.length, at)
    rest = trimmed.slice(at + ROUTINE_END.length)
  }
  const said = NOTES.find((note) => rest.startsWith(note))
  if (!said) return null
  const note = rest.startsWith(LOOK_ONLY_NOTE, said.length) ? said + LOOK_ONLY_NOTE : said
  const quiet = QUIET_NOTES.find((each) => rest.endsWith(`\n\n${each}`))
  const after = quiet ? rest.slice(note.length, -quiet.length).trimEnd() : rest.slice(note.length)
  // The note is the whole message, or a paragraph of its own: never the start of something the user wrote.
  if (after && !after.startsWith('\n\n')) return null
  return { routine, note: quiet ? `${note}${quiet}` : note, text: after.trimStart(), ...(said === WAKE_NOTE ? { wake: true as const } : {}) }
}

// Whether the turn the message began may end with nothing to say (quiet-reply.ts).
export const mayEndQuietly = (message: string): boolean => QUIET_NOTES.some((each) => message.trimEnd().endsWith(each))
