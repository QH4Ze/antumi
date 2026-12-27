import type { ChatItem, PullRequestNote } from '@antumi/protocol'
import type { ReactNode } from 'react'
import { t } from '../i18n'
import { PAUSED } from '../pull-request-headline'
import { useDisclosure } from '../chat-disclosure'
import { ChevronRightIcon } from './icons'

const EVENT = {
  'checks-failed': { mark: '✗', tone: 'bad', text: 'PullRequest.event.checksFailed' },
  comments: { mark: '○', tone: 'plain', text: 'PullRequest.event.comments' },
  conflict: { mark: '✗', tone: 'bad', text: 'PullRequest.event.conflict' },
  'checks-passed': { mark: '✓', tone: 'ok', text: 'PullRequest.event.checksPassed' },
  merged: { mark: '✓', tone: 'ok', text: 'PullRequest.event.merged' },
  closed: { mark: '–', tone: 'plain', text: 'PullRequest.event.closed' },
  pushed: { mark: '↑', tone: 'plain', text: 'PullRequest.event.pushed' },
  'push-failed': { mark: '✗', tone: 'bad', text: 'PullRequest.event.pushFailed' }
} as const

const nameOf = ({ host, number }: PullRequestNote) => `${host === 'gitlab' ? '!' : '#'}${number}`

// What happened on the pull request core watches, as a line between turns.
export function PullRequestEvent({ note, time }: { note: PullRequestNote; time: ReactNode }) {
  const { mark, tone, text } = note.event === 'paused' ? { mark: '‖', tone: 'wait', text: PAUSED[note.paused ?? 'undelivered'] } as const : EVENT[note.event]
  return (
    <div className="pr-event">
      <span className="pr-status-text pr-item-mark" data-tone={tone} aria-hidden="true">{mark}</span>
      <span className="pr-event-text">
        <a href={note.url} target="_blank" rel="noreferrer">{nameOf(note)}</a> {t(text, { count: note.count })}
        {note.names.length > 0 && <> · <span className="mono">{note.names.join(', ')}</span></>}
      </span>
      {time}
    </div>
  )
}

// The message core woke the agent with, folded: the lines above it say what of it matters.
export function PullRequestNews({ item }: { item: Extract<ChatItem, { kind: 'user' }> }) {
  const [open, setOpen] = useDisclosure(`pull-request:${item.id}`)
  const name = /[#!]\d+/.exec(item.text)?.[0] ?? 'PR'
  return (
    <div className="chat-tool-line" data-open={open || undefined}>
      <button type="button" className="chat-tool-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chat-tool-summary">{t('PullRequest.event.told', { name })}</span>
        <span className="chat-tool-chevron" aria-hidden="true"><ChevronRightIcon /></span>
      </button>
      {open && <div className="chat-subagent-text">{item.text}</div>}
    </div>
  )
}
