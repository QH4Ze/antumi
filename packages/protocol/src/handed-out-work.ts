import type { AgentCall } from './agent-profile'
import { AGENT_CALL_TOOLS } from './agent-profile'
import { openQuestion } from './caller-question'
import { SQUAD_CALL_TOOLS, squadCallState, type SquadCall } from './squad-call'
import { sendBackOf, type TaskCall } from './task-call'
import { headline } from './headline'

// What a conversation handed out, each by where it stands for the caller (feature agent-work-tools):
// owner, waiting on the user (an approval or a question only the user may answer); caller, on the
// caller's answer to its question; running, queued or at work; review, handed back and not
// accepted; ended, nothing more to come. sentBack: on a task not ended, what the user said sending
// it back onto the go it is on. doneGo: on a delegation or a team lately done that may be asked for
// more (recentlyDone, recentlyDoneTeam), the go it was done on.
export type HandedOutWaits = 'owner' | 'caller' | 'running' | 'review' | 'ended'
export type HandedOutKind = 'agent' | 'team' | 'task'
export type HandedOutItem = { kind: HandedOutKind; id: string; name: string; title: string; state: string; waits: HandedOutWaits; updatedAt: number; sentBack?: string; doneGo?: number }

const titleOf = (text: string) => {
  const line = headline(text)
  return line.length > 80 ? `${line.slice(0, 80)}…` : line
}

// recent: those of calls lately done and there to be asked for more, where that is to be told.
export function handedOutItems({ calls = [], teams = [], tasks = [], recent = [] }: { calls?: readonly AgentCall[]; teams?: readonly SquadCall[]; tasks?: readonly TaskCall[]; recent?: readonly { id: string }[] }): HandedOutItem[] {
  const done = new Set(recent.map((call) => call.id))
  return [
    ...calls.map((call): HandedOutItem => ({ kind: 'agent', id: call.id, name: call.profile.name, title: titleOf(call.instruction), state: call.state, updatedAt: call.updatedAt,
      waits: call.state === 'awaiting' ? (openQuestion(call) ? 'caller' : 'owner') : ['queued', 'starting', 'running'].includes(call.state) ? 'running' : 'ended',
      ...(done.has(call.id) ? { doneGo: call.attempt } : {}) })),
    ...teams.map((call): HandedOutItem => ({ kind: 'team', id: call.id, name: call.squad.name, title: titleOf(call.instruction), state: squadCallState(call), updatedAt: call.updatedAt,
      waits: call.completed ? 'ended' : call.state === 'awaiting' || call.state === 'paused' ? 'owner' : call.state === 'review' ? 'review' : ['queued', 'starting', 'running'].includes(call.state) ? 'running' : 'ended',
      ...(done.has(call.id) ? { doneGo: call.version } : {}) })),
    ...tasks.map((call): HandedOutItem => {
      const waits: HandedOutWaits = call.state === 'awaiting' ? (openQuestion(call) ? 'caller' : 'owner') : call.state === 'review' ? 'review' : ['queued', 'starting', 'running'].includes(call.state) ? 'running' : 'ended'
      const sentBack = waits === 'ended' ? null : sendBackOf(call)
      return { kind: 'task', id: call.id, name: call.name, title: titleOf(call.title), state: call.state, updatedAt: call.updatedAt, waits, ...(sentBack ? { sentBack: sentBack.text } : {}) }
    })
  ]
}

// The note a caller's next message carries when what it handed out stands otherwise than it was
// last told (told: the signature then, null for never): nothing when it stands as it did. What
// waits on the user comes first, then what waits on the caller, what runs, and what came back; a
// task the user sent back says what they said. A task the user accepted since is told once, as
// its caller is handed nothing for it. A member or team lately done is named once for each go it was done
// on; one no longer recent goes unsaid.
export function workNote(items: readonly HandedOutItem[], told: string | null): { text: string; signature: string } | null {
  const open = items.filter((item) => item.waits !== 'ended')
  const before = toldEntries(told)
  const stood = new Set(before.map((entry) => entry.join(':')))
  const done = items.filter((item) => item.doneGo !== undefined)
  const fresh = done.filter((item) => !stood.has(doneEntry(item).join(':'))).sort((a, b) => b.updatedAt - a.updatedAt)
  const entries = open.map((item) => [item.kind, item.id, item.waits])
  const openBefore = before.filter((entry) => !entry[2]?.startsWith(DONE))
  if (!fresh.length && entries.length === openBefore.length && entries.every((entry) => stood.has(entry.join(':')))) return null
  const signature = JSON.stringify([...entries, ...done.map(doneEntry)].sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)))
  const toldOpen = new Set(openBefore.map(([kind, id]) => `${kind}:${id}`))
  const accepted = items.filter((item) => item.kind === 'task' && item.state === 'done' && toldOpen.has(`task:${item.id}`))
  const label = (item: HandedOutItem) => item.kind === 'task' ? `任务「${item.title}」（交给 ${item.name}，callId ${item.id}）${item.sentBack ? `；用户验收时打回了它（不是你提的），说：「${clip(item.sentBack)}」` : ''}`
    : item.kind === 'team' ? `团队 ${item.name}：${item.title}（callId ${item.id}）` : `${item.name}：${item.title}（callId ${item.id}）`
  const sections: [HandedOutWaits | 'accepted' | 'done' | 'doneTeams', string][] = [
    ['owner', '在等用户处理（要用户确认的操作或只有用户能答的问题，你答不了，可以提醒用户去处理）：'],
    ['caller', `在等你回答（用 ${AGENT_CALL_TOOLS.reply} 回答）：`],
    ['running', '在进行：'],
    ['review', '交回了、等用户验收：'],
    ['accepted', '用户已经验收（已结束）：'],
    ['done', `最近完成、子会话还在（对同一件事的后续要求，用 ${AGENT_CALL_TOOLS.steer} 带 callId 发给它）：`],
    ['doneTeams', `最近由用户验收的团队（对同一件事的后续要求，用 ${SQUAD_CALL_TOOLS.message} 带 callId 发给它）：`]
  ]
  const named = fresh.slice(0, MAX_DONE)
  const lines = sections.flatMap(([waits, heading]) => {
    const listed = waits === 'accepted' ? accepted : waits === 'done' ? named.filter((item) => item.kind !== 'team') : waits === 'doneTeams' ? named.filter((item) => item.kind === 'team') : open.filter((item) => item.waits === waits)
    return listed.length ? [heading, ...listed.map((item) => `- ${label(item)}`)] : []
  })
  return { signature, text: open.length ? lines.join('\n') : [...lines, '派出的活都已经结束，没有还在进行的。'].join('\n') }
}

const clip = (text: string) => text.length > 500 ? `${text.slice(0, 500)}…` : text

// How many members and teams lately done a note names, the latest first.
const MAX_DONE = 5
const DONE = 'done#'
const doneEntry = (item: HandedOutItem) => [item.kind, item.id, `${DONE}${item.doneGo ?? 0}`]

// What a signature lists, each as [kind, id, how it stood].
function toldEntries(told: string | null): string[][] {
  try {
    const listed: unknown = JSON.parse(told ?? '[]')
    return Array.isArray(listed) ? listed.flatMap((item) => Array.isArray(item) ? [item.map(String)] : []) : []
  } catch {
    return []
  }
}

const PREFIX = '（派出的活现在的情况，由 Antumi 附上，不是用户说的话：\n'
const END = '\n对还开着的活的后续要求，发给原来的成员或任务；情况说明到此为止。）'

// The note ahead of the message; clients show the message without it (withoutMessageNotes).
export function workNoteMessage(note: string, text: string): string {
  return `${PREFIX}${note}${END}\n\n${text}`
}

export function hasWorkNote(text: string): boolean {
  const trimmed = text.trimStart()
  return trimmed.startsWith(PREFIX) && trimmed.includes(END)
}

// What was sent after such a note; any other message whole.
export function withoutWorkNote(text: string): string {
  if (!hasWorkNote(text)) return text
  const trimmed = text.trimStart()
  return trimmed.slice(trimmed.indexOf(END, PREFIX.length) + END.length).trimStart()
}
