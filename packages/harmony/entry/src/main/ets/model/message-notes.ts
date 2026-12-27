// What core puts ahead of a message for its agent, taken off for the user to read, as protocol's
// withoutMessageNotes (agent-update.ts), which ArkTS cannot run. protocol keeps the messages both
// are held to (message-notes.cases.ts): a note added or worded anew there fails
// test/message-notes.test.ts until it is followed here.

interface Note {
  start: string
  end: string
  // What lies between start and end: any, line (no line break) or word (no white space).
  within: string
}

const SYSTEM = '（Antumi 系统说明，不是用户说的话，不必提起：'
const RENEWED = '（Antumi 系统说明，不是用户说的话，不必回复或提起：用户在 Antumi 的智能体设置里'
const RENEWED_TO = '，所以这条会话换了新的会话接着聊。之前的对话在移交文件 '
const RENEWED_END = '，先读它了解上下文；以你这次启动时收到的指令为准，移交记录里此前的名字和说法不再适用。下面是这次要处理的消息。）'
const UPDATE_END = '\n（配置更新到此为止。）'
const MEMORY_END = '\n记忆更新到此为止。）'

const NOTES: Note[] = [
  // Questions put aside, proposals dealt with, and the user's answers.
  { start: '（用户关掉了你用 ask_user 留下的问题，没有回答，由 Antumi 附上：\n', end: '\n不要再问同样的问题。）', within: 'any' },
  { start: '（用户处理了你用 antumi_propose 提的提议，由 Antumi 附上：\n', end: '\n以上由 Antumi 附上。）', within: 'any' },
  { start: '（用户回答了你用 ask_user 留给他的问题，由 Antumi 附上。', end: '按这些回答接着做；回答不等于批准任何操作。）\n\n', within: 'line' },
  // Results of routines, what it handed out, its memory.
  { start: `${SYSTEM}有 `, end: '\n定时任务的结果到此为止。）', within: 'any' },
  { start: '（派出的活现在的情况，由 Antumi 附上，不是用户说的话：\n', end: '\n对还开着的活的后续要求，发给原来的成员或任务；情况说明到此为止。）', within: 'any' },
  { start: `${SYSTEM}你的记忆有更新。`, end: MEMORY_END, within: 'any' },
  { start: '（Antumi：你的记忆有更新，由 Antumi 附上，不是用户说的话。', end: MEMORY_END, within: 'any' },
  { start: '（委派的成员正在修改文件：', end: '。这一轮只讨论、阅读和规划：不要修改这些目录里的文件，也不要运行会改动它们的命令；要改的等成员的结果交回后再做。）', within: 'line' },
  // Who the agent is now, as said today and before.
  { start: `${SYSTEM}用户在 Antumi 的智能体设置里修改了你的配置。从这条消息起，`, end: UPDATE_END, within: 'any' },
  { start: '（Antumi（运行你的应用）附上的配置更新，不是用户在对话里说的话：用户在 Antumi 的智能体设置里修改了你的配置。从这条消息起，', end: UPDATE_END, within: 'any' },
  { start: '（用户修改了你的配置。从这条消息起，', end: '\n（配置说明到此为止。）', within: 'any' },
  // Why a home conversation goes on in a new session.
  { start: `${RENEWED}修改了你的名字或工作指令${RENEWED_TO}`, end: RENEWED_END, within: 'word' },
  { start: `${RENEWED}更换了模型服务商${RENEWED_TO}`, end: RENEWED_END, within: 'word' },
  { start: '（我切换了分支：', end: '。文件已经变了，需要时请重新读。）', within: 'line' }
]

// Where the note at the start of the text ends; -1 with none there.
function noteEnd(text: string): number {
  for (const note of NOTES) {
    if (!text.startsWith(note.start)) continue
    const end = text.indexOf(note.end, note.start.length)
    if (end < 0) continue
    const inside = text.slice(note.start.length, end)
    if (note.within === 'line' && inside.indexOf('\n') >= 0) continue
    if (note.within === 'word' && (inside.length === 0 || /\s/.test(inside))) continue
    return end + note.end.length
  }
  return -1
}

function withoutNotes(text: string): string {
  let rest = text
  while (true) {
    const trimmed = rest.trimStart()
    const end = noteEnd(trimmed)
    if (end < 0) return rest
    rest = trimmed.slice(end).trimStart()
  }
}

// How a run nobody typed opens (protocol's scheduled-run-note.ts).
const WAKE_NOTE = '（这是你自己用 wake_me 约的叫醒，由 Antumi 按时发来，不是用户说的话。用户现在不一定在：需要他确认的操作照常提出，等他回来处理，不要为了绕开确认换一种做法。下面是你当时写给自己的。）'
const RUN_NOTES = [
  '这是我预约的无人值守运行，现在没有人能回答你：不要停下来等我确认，直接做下去；做完后运行相关的检查和测试，总结做了什么、还有什么没做。遇到必须由我决定的问题，写清楚问题和你的建议后停下。',
  '这是我预约的运行，我现在不一定在：需要我确认的操作照常提出，我回来后处理，不要为了绕开确认换一种做法；做完后运行相关的检查和测试，总结做了什么、还有什么没做。',
  WAKE_NOTE
]
const LOOK_ONLY_NOTE = '这次只看不改：只阅读、检查和汇报，可以运行不改动项目的命令，不要修改、新建或删除文件，也不要提交或运行会写入项目的命令；需要改的写进总结，由我决定。'
// How one that may come to nothing to say ends: a run's, a wake-up's own, and as both once did.
const QUIET_NOTES = [
  '（Antumi 附：上面要你告诉用户的，查到了就写在最后的回复里，哪怕很短。只有确实没有要告诉用户的，最后才只回 NO_REPLY，不加别的字。）',
  '（Antumi 附：要等的事有了结果，就把结果告诉用户，哪怕很短。只有还没有结果、也没有别的要告诉用户时，最后才只回 NO_REPLY，不加别的字。）',
  '（Antumi 附：没有需要告诉用户的，最后只回 NO_REPLY，不加别的字。）'
]
const ROUTINE_START = '（定时任务「'
const ROUTINE_END = '」）'

export interface ScheduledRun {
  // The routine that sent it; null for a run without one.
  routine: string | null
  // A wake-up the agent booked itself.
  wake: boolean
  text: string
}

function parseRun(message: string): ScheduledRun | null {
  let rest = message.trimStart()
  let routine: string | null = null
  if (rest.startsWith(ROUTINE_START)) {
    let at = -1
    for (const note of RUN_NOTES) {
      const found = rest.indexOf(`${ROUTINE_END}${note}`, ROUTINE_START.length)
      if (found > ROUTINE_START.length && (at < 0 || found < at)) at = found
    }
    if (at < 0) return null
    routine = rest.slice(ROUTINE_START.length, at)
    rest = rest.slice(at + ROUTINE_END.length)
  }
  const said = RUN_NOTES.find((note: string) => rest.startsWith(note))
  if (said === undefined) return null
  let after = rest.slice(said.length)
  if (after.startsWith(LOOK_ONLY_NOTE)) after = after.slice(LOOK_ONLY_NOTE.length)
  const quiet = QUIET_NOTES.find((note: string) => after.endsWith(`\n\n${note}`))
  if (quiet !== undefined) after = after.slice(0, -quiet.length).trimEnd()
  // The note is the whole message, or a paragraph of its own: never the start of something the user wrote.
  if (after.length > 0 && !after.startsWith('\n\n')) return null
  return { routine: routine, wake: said === WAKE_NOTE, text: after.trimStart() }
}

// The scheduled run a message started; null for one somebody typed.
export function scheduledRunIn(text: string): ScheduledRun | null {
  return parseRun(withoutNotes(text))
}

// A message as its sender wrote it, without the notes core put before it for its agent.
export function withoutMessageNotes(text: string): string {
  const said = withoutNotes(text)
  const run = parseRun(said)
  return run !== null ? run.text : said
}

// Whether the turn the message began may end with nothing to say (model/quiet-turn.ts).
export function mayEndQuietly(text: string): boolean {
  const said = text.trimEnd()
  return QUIET_NOTES.some((note: string) => said.endsWith(note))
}

// The message that starts an agent on a handoff (protocol's handoff.ts): an instruction to read the
// handoff file, then what the user added, before which a renewed home once had a word of core's.
const HANDOFF_START = '请先阅读 Antumi 移交文件 '
const HANDOFF_END = '，结合当前项目目录现状继续协助用户。'
const RENEWED_HOME_NOTE = '（Antumi 附上的说明：用户在 Antumi 的智能体设置里修改了你的名字或工作指令，所以这条会话换了新的会话接着聊。以你这次启动时收到的指令为准，移交记录里此前的名字和说法不再适用。）'

// What the user added to a handoff, '' for nothing; null for any other message.
export function handoffNote(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith(HANDOFF_START)) return null
  const end = trimmed.indexOf(HANDOFF_END, HANDOFF_START.length)
  if (end < 0) return null
  const path = trimmed.slice(HANDOFF_START.length, end)
  if (path.length === 0 || /\s/.test(path)) return null
  const note = trimmed.slice(end + HANDOFF_END.length).trim()
  return note.startsWith(RENEWED_HOME_NOTE) ? note.slice(RENEWED_HOME_NOTE.length).trim() : note
}
