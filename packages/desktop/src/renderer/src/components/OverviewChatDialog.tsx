import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { Conversation } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { markRoutineRunSeen, openOverviewChat, useCore, useHostKey } from '../core-store'
import { useHostOf } from '../front-host'
import { HostScope } from '../host-scope'
import { t } from '../i18n'
import { useInitialMessages } from '../initial-messages'
import { useAgentIdentity } from '../agent-identity'
import type { HostRow } from '../overview'
import { followPanelsOut, leaveOverview } from '../overview-leave'
import { nextWaiting } from '../overview-stream'
import { closeOverviewChat, useWindow } from '../window-store'
import { ProfileAvatar } from './AgentAvatar'
import { ConversationChat } from './ConversationChat'
import { ErrorToast } from './ErrorToast'
import { RowHostMark } from './HostMark'
import { AgentIcon, ChevronRightIcon, CloseIcon } from './icons'
import { useOverviewSurface } from './overview-surface'
import { primaryProjectName } from './ProjectPicker'

// The whole of a conversation over the overview, to read and answer without leaving it. Only the
// user opens it: what happens elsewhere waits in the stream.
export function OverviewChatDialog({ mine }: { mine: readonly HostRow[] }) {
  const id = useWindow((s) => s.overviewChat?.id ?? null)
  return id === null ? null : <ChatDialog id={id} mine={mine} />
}

// What takes the keyboard as a chat comes up: what it asks, else its input.
const FIRST = ['.chat-intervention :is([data-option], .chat-ask-input)', '.chat-intervention .chat-request[tabindex]', '.chat-intervention [role="radio"][tabindex="0"]', '.chat-dock-composer:not([hidden]) .chat-input'] as const

function ChatDialog({ id, mine }: { id: string; mine: readonly HostRow[] }) {
  useOccludesBrowser()
  const host = useHostOf(id)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const error = useWindow((s) => s.error)
  const next = nextWaiting(mine, id)

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  const close = () => {
    dialog.current?.close()
    closeOverviewChat()
    // The row of the chat last shown, which may not be the one that was clicked.
    document.querySelector<HTMLElement>(`.overview-page button[data-chat="${id}"]`)?.focus({ preventScroll: true })
  }
  const latest = useRef(close)
  latest.current = close

  useEffect(() => followPanelsOut(id), [id])

  // A conversation just made takes nothing in its input until its first message is off; the dialog
  // holds the keyboard for it meanwhile.
  const opening = useInitialMessages((messages) => messages[id] !== undefined)
  const focusedFor = useRef<string | null>(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const element = dialog.current
      if (!element) return
      const waited = focusedFor.current === id
      focusedFor.current = id
      if (waited && document.activeElement !== element && document.activeElement !== document.body) return
      const first = FIRST.reduce<HTMLElement | null>((found, each) => found ?? element.querySelector<HTMLElement>(each), null)
      first?.focus({ preventScroll: true })
      if (!first || document.activeElement !== first) element.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [id, opening])

  // Escape closes the dialog, before a card in it reads it as a refusal or the input as an
  // interruption; a menu open in it closes first.
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      if (element.querySelector(':popover-open, .chat-input-card .menu-list')) return
      event.preventDefault()
      event.stopPropagation()
      latest.current()
    }
    element.addEventListener('keydown', onKeyDown, true)
    return () => element.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <dialog ref={dialog} tabIndex={-1} className="modal overview-chat-dialog" aria-labelledby={titleId}
      onCancel={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); close() } }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      <HostScope key={host} host={host}><Chat key={id} id={id} titleId={titleId} onClose={close} /></HostScope>
      {next.id !== null && next.count > 0 && <footer className="overview-chat-next">
        <span>{t('OverviewStream.moreWaiting', { count: next.count })}</span>
        <button type="button" className="button ghost" onClick={() => { if (next.id !== null) openOverviewChat(next.id) }}>{t('ChatRequestCards.next')}<ChevronRightIcon /></button>
      </footer>}
      {error && <ErrorToast message={error} />}
    </dialog>
  )
}

function Chat({ id, titleId, onClose }: { id: string; titleId: string; onClose: () => void }) {
  const conversation = useCore((s) => s.conversations[id])
  // Gone with its host, or deleted elsewhere.
  useEffect(() => { if (!conversation) closeOverviewChat() }, [conversation])
  return conversation ? <OpenChat conversation={conversation} titleId={titleId} onClose={onClose} /> : null
}

function OpenChat({ conversation, titleId, onClose }: { conversation: Conversation; titleId: string; onClose: () => void }) {
  const host = useHostKey()
  const surface = useOverviewSurface(conversation)
  const { id, profile, projectPaths, routineId } = conversation
  const task = useCore((s) => (conversation.taskId ? s.tasks[conversation.taskId] : undefined))
  const paths = projectPaths.length > 0 && !task ? projectPaths : task?.repos.map((repo) => repo.path) ?? []
  const turn = conversation.chat?.turn
  // As on the conversation's page: a run that ends in view has been looked at.
  useEffect(() => { if (routineId && document.hasFocus()) markRoutineRunSeen(id) }, [id, routineId, turn])
  const { label, icon } = useAgentIdentity(conversation)
  const about = [profile?.name ?? label, paths.length > 0 ? primaryProjectName(host, paths) : null].filter(Boolean).join(' · ')
  return <>
    <header className="modal-header overview-chat-header">
      <span className="overview-chat-who" aria-hidden="true">{profile ? <ProfileAvatar profile={profile} /> : <AgentIcon agent={conversation.agent} icon={icon} />}</span>
      <div className="overview-chat-heading">
        <h2 id={titleId} title={task?.title ?? conversation.title}>{task?.title ?? conversation.title}</h2>
        <p className="muted">{about}<RowHostMark /></p>
      </div>
      <button type="button" className="button" onClick={() => leaveOverview({ to: 'chat', id })}>{t('OverviewStream.openPage')}</button>
      <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
    </header>
    <ConversationChat conversation={conversation} surface={surface} variant="dialog" />
  </>
}
