import { useEffect, useId, useRef, useState } from 'react'
import type { HostKey } from '../../../shared/backend-location'
import type { RowAnswer } from '../answered-rows'
import { useChat } from '../chat-state'
import { useWatchedChatOf } from '../chat-watch'
import { useCore, useHostKey } from '../core-store'
import { HostScope } from '../host-scope'
import { coreOf } from '../hosts'
import { t, tr } from '../i18n'
import { agoText, chatDayAndTime } from '../labels'
import type { HostRow, OverviewRow } from '../overview'
import { leaveOverview } from '../overview-leave'
import { lastSaid, rowChat, rowId, rowOffer, type StreamRow, type StreamSection } from '../overview-stream'
import { markRoutineAllSeen } from '../routines'
import { useWindow } from '../window-store'
import { CheckIcon, ChevronRightIcon } from './icons'
import { ApprovalActions, FailedRunActions, UnreadActions, useOpenChat, WaitingActions } from './OverviewRowActions'
import { KIND_LABEL, OverviewWhere, OverviewWho, rowTaskId, useRowName } from './OverviewWho'
import { useShown } from './use-shown'

// Looked at: every chat the row stands for, as a task's may be several.
function markSeen(host: HostKey, row: OverviewRow): void {
  if (row.routineId) {
    markRoutineAllSeen(host, row.routineId)
    return
  }
  coreOf(host).setState((state) => {
    const ids = new Set([row.conversationId])
    const taskId = rowTaskId(row)
    if (taskId) {
      ids.add(state.tasks[taskId]?.conversationId ?? undefined)
      for (const conversation of Object.values(state.conversations)) {
        if (conversation.taskId === taskId || (conversation.squadRunId && state.squadRuns[conversation.squadRunId]?.taskId === taskId)) ids.add(conversation.id)
      }
      for (const run of Object.values(state.squadRuns)) {
        if (run.taskId !== taskId) continue
        ids.add(run.leaderConversationId ?? undefined)
        for (const work of run.works) ids.add(work.conversationId ?? undefined)
      }
    }
    return { unseen: Object.fromEntries(Object.entries(state.unseen).filter(([id]) => !ids.has(id))) }
  })
}

// Opens what a row is about: its chat in the dialog, else the page that has the rest of it.
export function useOpenRow(row: HostRow): () => void {
  const host = useHostKey()
  const chat = rowChat(row)
  const task = useCore((s) => {
    const run = s.schedules.find((each) => each.id === row.scheduleId)
    const id = rowTaskId(row) ?? (run?.target.kind === 'task' ? run.target.taskId : null)
    return id && s.tasks[id] ? id : null
  })
  const open = useOpenChat(chat, row.attention)
  if (open && (chat || row.attention)) return open
  if (task) return () => leaveOverview({ to: 'task', id: task })
  return () => leaveOverview({ to: row.routineId ? 'routines' : 'schedules', host })
}

// A chat's items while its row is on screen, or for as long as something is being answered there:
// letting go drops them, and with them what was picked and typed.
function useRowChat(chat: string | null, element: HTMLElement | null, engaged: boolean) {
  const host = useHostKey()
  const known = useCore((s) => Boolean(chat && s.conversations[chat]))
  const shown = useShown(element)
  return useWatchedChatOf(host, known && (shown || engaged) ? chat : null)
}

function Row({ row, section, answer }: { row: HostRow; section: StreamSection; answer: RowAnswer }) {
  const host = useHostKey()
  const why = useId()
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [engaged, setEngaged] = useState(false)
  const chat = rowChat(row)
  const conversation = useCore((s) => (chat ? s.conversations[chat] : undefined))
  const offer = rowOffer(row, section)
  const items = useRowChat(chat, element, engaged && offer === 'question')
  // Kept once read, so a row scrolled away does not change its height behind the user.
  const said = useRef('')
  said.current = lastSaid(items) || said.current
  // Its line is kept for a chat not read yet; one read with nothing said gives the line up for good.
  const loaded = useChat((s) => Boolean(chat && s[chat]))
  const read = useRef(false)
  if (loaded) read.current = true
  const open = useOpenRow(row)
  const current = useWindow((s) => chat !== null && s.overviewChat?.id === chat)
  const name = useRowName(row)
  const reason = section === 'unread' ? 'unread' : row.failed ? 'crashed' : row.attention?.primaryReason
  const reasonText = section === 'unread' ? t('OverviewStream.newReply') : row.reason
  const glyph = section === 'unread' ? 'unseen' : reason === 'crashed' ? 'failed' : reason === 'review' ? 'idle' : 'awaiting'
  return (
    <div ref={setElement} className="overview-item" data-section={section} data-current={current || undefined}>
      <button type="button" className="overview-open" data-overview-row data-chat={chat ?? undefined} aria-label={t('OverviewView.open', { value1: row.title })} aria-describedby={why} onClick={open}>
        <span className="overview-open-line">
          <OverviewWho row={row} glyph={glyph} state={reasonText} />
          <span className="overview-title"><span title={row.title}>{row.title}</span></span>
          <span id={why} className="overview-badge" data-reason={reason} title={reasonText}>{reasonText}</span>
          <OverviewWhere row={row} />
          <time className="overview-time" dateTime={new Date(row.at).toISOString()} title={chatDayAndTime(row.at)}>{agoText(row.at)}</time>
          <ChevronRightIcon />
        </span>
        {conversation && (said.current || !read.current) && <span className="overview-excerpt">{said.current}</span>}
      </button>
      <div className="overview-act" onPointerDown={() => setEngaged(true)} onInput={() => setEngaged(true)}
        onClick={(event) => { if (!(event.target instanceof Element && event.target.closest('button, input, textarea, select, a, summary, label'))) open() }}>
        {row.kind === 'squad' && row.detail && <p className="overview-asked">{row.detail}</p>}
        {offer === 'read' ? <UnreadActions row={row} conversation={conversation} answer={answer} onSeen={() => markSeen(host, row)} />
          : offer === 'page' ? <FailedRunActions row={row} kind={KIND_LABEL[row.kind]} answer={answer} onSeen={() => markSeen(host, row)} />
          : row.attention && <WaitingActions item={row.attention} conversation={conversation} items={items} name={name} answer={answer} />}
        {!!row.members?.length && <details className="overview-members">
          <summary>{tr('OverviewView.findMember', { value1: row.members.length })}</summary>
          <ul>{row.members.map((member) => <li className="overview-member" key={member.conversationId}>
            <span>{member.title}{member.request && ` · ${member.request.title}${member.request.open > 1 ? t('OverviewView.more', { value1: member.request.open - 1 }) : ''}`}</span>
            <span className="overview-actions"><ApprovalActions item={member} /></span>
          </li>)}</ul>
        </details>}
      </div>
    </div>
  )
}

const rowHeads = (within: ParentNode) => [...within.querySelectorAll<HTMLElement>('[data-overview-row]')]

// The keyboard stays in the list as the row it was in goes: on the one after it, else before.
function passFocusOn(entry: HTMLElement): void {
  const heads = rowHeads(entry.closest('.overview-stream') ?? entry)
  const own = heads.findIndex((head) => entry.contains(head))
  const next = entry.nextElementSibling?.querySelector<HTMLElement>('[data-overview-row]') ?? heads[own + 1] ?? entry.previousElementSibling?.querySelector<HTMLElement>('[data-overview-row]')
  next?.focus({ preventScroll: true })
}

function Entry({ entry: { row, answered }, section, answerOf }: { entry: StreamRow; section: StreamSection; answerOf: (row: HostRow, section: StreamSection) => RowAnswer }) {
  const element = useRef<HTMLLIElement>(null)
  const own = answerOf(row, section)
  // A button that goes busy drops the keyboard, so whether it was here is noted before that.
  const focused = useRef(false)
  const holdsFocus = () => Boolean(element.current?.contains(document.activeElement))
  const answer: RowAnswer = {
    ...own,
    sending: () => {
      focused.current = holdsFocus()
      own.sending()
    },
    done: (text) => {
      if (element.current && (holdsFocus() || (focused.current && document.activeElement === document.body))) passFocusOn(element.current)
      own.done(text)
    }
  }
  const said = answered && answered.phase !== 'sending'
  return (
    <li ref={element} className="overview-slot" data-phase={answered?.phase}>
      <div className="overview-slot-body">
        {said ? <p className="overview-done" role="status"><CheckIcon />{answered.text} · {row.title}</p>
          : <Row row={row} section={section} answer={answer} />}
      </div>
    </li>
  )
}

// A lane of the page: what it holds, or a word that it holds nothing.
export function OverviewGroup({ title, count, rows, section, answerOf, lane, empty }: { title: string; count: number; rows: readonly StreamRow[]; section: StreamSection; answerOf: (row: HostRow, section: StreamSection) => RowAnswer; lane: string; empty: string }) {
  return (
    <section className="overview-group" data-lane={lane} aria-label={title}>
      <h3>{title}{count > 0 && <span className="overview-count">{count}</span>}</h3>
      {rows.length === 0 ? <p className="overview-lane-empty">{empty}</p> : <ul className="overview-slots">
        {rows.map((entry) => <HostScope key={rowId(entry.row)} host={entry.row.host}><Entry entry={entry} section={section} answerOf={answerOf} /></HostScope>)}
      </ul>}
    </section>
  )
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))

// J and K go through the rows while the page has the keyboard to itself; Enter is the button's own.
export function useRowKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const step = event.key.toLowerCase() === 'j' ? 1 : event.key.toLowerCase() === 'k' ? -1 : 0
      if (step === 0 || typing(event.target) || document.querySelector('dialog[open], .context-menu, .menu-lifted')) return
      const heads = rowHeads(document)
      const within = heads.findIndex((head) => head.closest('.overview-slot')?.contains(document.activeElement))
      const next = heads[within === -1 ? 0 : Math.min(Math.max(within + step, 0), heads.length - 1)]
      if (!next) return
      event.preventDefault()
      next.focus()
      next.scrollIntoView({ block: 'nearest' })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
