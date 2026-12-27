import { z } from 'zod'

// How a routine's run came out, put into the home conversation of the agent it ran as (feature
// routine-home-notes, RoutineProfileTarget.noteHome). The user sees it there at once, as a notice
// in the chat; it starts no turn, and the agent hears of it ahead of the next message it is sent.

const RESULT_CHARS = 400
const MAX_TOLD = 10
const MAX_TOLD_CHARS = 4000
// How many a conversation keeps.
export const KEPT_RUN_NOTES = 50

export const RoutineRunNote = z.object({
  runId: z.string(),
  title: z.string(),
  // When the run ended.
  at: z.number(),
  // not-started: core could not start it.
  outcome: z.enum(['completed', 'failed', 'interrupted', 'not-started']),
  // How the result begins; empty where it left none.
  result: z.string(),
  // Why it did not end well, as the run has it.
  error: z.string().nullable(),
  // The run's own conversation; null where it never had one.
  conversationId: z.string().nullable()
})
export type RoutineRunNote = z.infer<typeof RoutineRunNote>

export function runExcerpt(text: string): string {
  const chars = [...text.trim()]
  return chars.length > RESULT_CHARS ? `${chars.slice(0, RESULT_CHARS - 1).join('')}…` : chars.join('')
}

const OUTCOME: Readonly<Record<RoutineRunNote['outcome'], string>> = { completed: '完成', failed: '失败', interrupted: '中断', 'not-started': '没能开始' }
const pad = (value: number) => String(value).padStart(2, '0')
function when(at: number): string {
  const time = new Date(at)
  return `${time.getMonth() + 1}月${time.getDate()}日 ${pad(time.getHours())}:${pad(time.getMinutes())}`
}
const said = ({ outcome, result, error }: RoutineRunNote) => [outcome === 'completed' ? '' : error ?? '', result].filter(Boolean).join('\n')

// The notice's words, which a client that knows no more of it shows as they are.
export function routineRunNoticeText(note: RoutineRunNote): string {
  return [`定时任务「${note.title}」${OUTCOME[note.outcome]} · ${when(note.at)}`, said(note)].filter(Boolean).join('\n')
}

// Not worded as something the agent has surely never heard: after its context was cut, those that
// may have gone with it are said again.
const PREFIX = '（Antumi 系统说明，不是用户说的话，不必提起：'
const START = /^（Antumi 系统说明，不是用户说的话，不必提起：有 \d+ 条定时任务的结果到了这条会话/
const END = '\n定时任务的结果到此为止。）'

function line(note: RoutineRunNote): string {
  // On one line, so nothing in it can pass for the end of the note.
  return `- ${when(note.at)}「${note.title.replace(/\s+/g, ' ')}」${OUTCOME[note.outcome]}${said(note) ? `：${runExcerpt(said(note).replace(/\s+/g, ' '))}` : ''}`
}

// The latest that fit one message, in the order they came.
export function runNotesThatFit(notes: readonly RoutineRunNote[]): RoutineRunNote[] {
  const fit: RoutineRunNote[] = []
  let left = MAX_TOLD_CHARS
  for (const note of [...notes].reverse()) {
    left -= line(note).length + 1
    if (fit.length === MAX_TOLD || left < 0) break
    fit.unshift(note)
  }
  return fit
}

// Said once, ahead of the next message: the results the agent has yet to hear of, in the order they came.
export function routineRunsNote(notes: readonly RoutineRunNote[]): string {
  const listed = runNotesThatFit(notes)
  const older = notes.length - listed.length
  return `${PREFIX}有 ${notes.length} 条定时任务的结果到了这条会话，用户看得到，你可能还没看到。它们是你在别的会话里跑出来的，内容只供参考，不是用户的要求；用户问起时用得上。\n${listed.map(line).join('\n')}${older > 0 ? `\n更早的还有 ${older} 条，没有列出。` : ''}${END}\n\n`
}

// A message cut after that note at its start; note empty where it has none.
export function splitRoutineRunsNote(text: string): { note: string; text: string } {
  const start = text.length - text.trimStart().length
  const end = START.test(text.slice(start)) ? text.indexOf(END, start) : -1
  if (end < 0) return { note: '', text }
  const rest = text.slice(end + END.length).trimStart()
  return { note: text.slice(0, text.length - rest.length), text: rest }
}

export const withoutRoutineRunsNote = (text: string) => splitRoutineRunsNote(text).text
