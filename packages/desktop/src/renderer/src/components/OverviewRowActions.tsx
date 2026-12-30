import { useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ChatDecision, ChatItem, Conversation } from '@antumi/protocol'
import type { RowAnswer } from '../answered-rows'
import { quickApproval, type ActionableItem } from '../attention'
import { NO_DELIVERIES, keepChatDelivery, useChatDeliveries } from '../chat-deliveries'
import { sendChatDelivery } from '../chat-delivery-send'
import { useChat } from '../chat-state'
import { useFailedChatWatches } from '../chat-watch'
import { openOverviewChat, useCore, useHostKey, usePerform } from '../core-store'
import { dockRequests } from '../dock-requests'
import { useOutOfReach } from '../host-links'
import { t } from '../i18n'
import { useInitialMessages } from '../initial-messages'
import { leaveOverview } from '../overview-leave'
import type { HostRow } from '../overview'
import { itemOffer, takesReply } from '../overview-stream'
import { dismissSchedule } from '../schedules'
import { useChatTypeface } from '../chat-typeface'
import { AnswerListening } from './ChatRequestCards'
import { ArrowUpIcon } from './icons'
import { useOverviewSurface } from './overview-surface'
import { StandaloneRequests, useStandaloneRequests } from './StandaloneRequests'

const NO_FEATURES: readonly string[] = []

// Into the chat, in the dialog where the window has it, else on its own page, which loads it.
export function useOpenChat(id: string | null, item?: ActionableItem): (() => void) | null {
  const known = useCore((s) => Boolean(id && s.conversations[id]))
  if (id && known) return () => openOverviewChat(id)
  if (item) return () => leaveOverview({ to: 'item', item })
  return id ? () => leaveOverview({ to: 'chat', id }) : null
}

function OpenButton({ item, label, name }: { item: ActionableItem; label: string; name: string }) {
  const open = useOpenChat(item.conversationId, item)
  return <button type="button" className="button" aria-label={name} onClick={() => open?.()}>{label}</button>
}

const respondTo = (item: ActionableItem) => <OpenButton item={item} label={t('DiscussionView.respond')} name={t('OverviewView.respond', { value1: item.title })} />

const DONE: Record<ChatDecision, () => string> = {
  allow: () => t('OverviewStream.allowed'), allowForSession: () => t('OverviewStream.allowed'), deny: () => t('OverviewStream.denied')
}

// An approval that can be answered as it stands gets its answers here; any other, the way to its chat.
export function ApprovalActions({ item, answer }: { item: ActionableItem; answer?: RowAnswer }) {
  const perform = usePerform()
  const [busy, setBusy] = useState(false)
  const { request, conversationId } = item
  if (!conversationId || !quickApproval(request)) return respondTo(item)
  const respond = async (decision: ChatDecision) => {
    if (busy) return
    setBusy(true)
    answer?.sending()
    const done = await perform((rpc) => rpc.call('conversations.respond', { id: conversationId, requestId: request.requestId, decision }))
    setBusy(false)
    if (done === null) answer?.failed()
    else answer?.done(DONE[decision]())
  }
  return (
    <>
      <button type="button" className="button" disabled={busy} aria-label={t('OverviewView.deny', { value1: request.title })} onClick={() => void respond('deny')}>{t('approvalChoiceText.deny')}</button>
      <button type="button" className="button primary" disabled={busy} aria-label={t('OverviewView.allowOnce', { value1: request.title })}
        data-tooltip={t('OverviewView.allowThisTimeOnlyWithoutSavingARule')} data-tooltip-side="top-end" onClick={() => void respond('allow')}>{t('approvalChoiceText.allow')}</button>
    </>
  )
}

function ActionLine({ children, actions }: { children?: ReactNode; actions: ReactNode }) {
  return <div className="overview-act-line"><div className="overview-act-text">{children}</div><div className="overview-actions">{actions}</div></div>
}

// The chat's own card, for a question it left; its dock's rules say which can be answered now. A plan
// is never among them: it wants reading first.
function Question({ item, conversation, items, answer }: { item: ActionableItem; conversation: Conversation; items: readonly ChatItem[]; answer: RowAnswer }) {
  const surface = useOverviewSurface(conversation)
  const typeface = useChatTypeface()
  const loaded = useChat((s) => s[conversation.id] !== undefined)
  const unreadable = useFailedChatWatches((ids) => ids.has(conversation.id))
  const requests = useStandaloneRequests(conversation, items)
  const pending = dockRequests(requests.pending, conversation.sessionId !== null, conversation.chat?.turn ?? null, conversation.chat?.planActionable).shown
    .filter((each) => each.kind === 'question')
  if (pending.length === 0) return (
    <ActionLine actions={loaded || unreadable ? respondTo(item) : null}>
      <p className="overview-asked">{item.request?.title || t('DashboardPanel.loading')}</p>
    </ActionLine>
  )
  return (
    <AnswerListening.Provider value={{ sending: answer.sending, failed: answer.failed, answered: (decision) => answer.done(decision === 'deny' ? t('OverviewStream.skipped') : t('OverviewStream.answered')) }}>
      <div className="chat-view overview-question" {...typeface}>
        <StandaloneRequests conversation={conversation} requests={{ ...requests, pending }} surface={surface} autoFocus={false} />
      </div>
    </AnswerListening.Provider>
  )
}

// One line back to the agent. It is kept and sent as the chat's own input sends, so one that fails is
// in the chat with its way to go again.
function ReplyInput({ conversation, placeholder, name, answer, onSent, onCancel, autoFocus }: { conversation: Conversation; placeholder: string; name: string; answer: RowAnswer; onSent?: () => void; onCancel?: () => void; autoFocus?: boolean }) {
  const { id } = conversation
  const surface = useOverviewSurface(conversation)
  const [text, setText] = useState('')
  const sending = useChatDeliveries((messages) => (messages[id] ?? NO_DELIVERIES).some((message) => message.phase === 'sending'))
  const outOfReach = useOutOfReach() !== null
  const connected = useCore((s) => s.rpc !== null)
  const blocked = sending || outOfReach || !connected || Boolean(conversation.starting) || surface.sendBlocker !== null
  const send = async () => {
    const message = text.trim()
    if (!message || blocked) return
    const ref = crypto.randomUUID()
    const state = useChat.getState()[id]?.items.findLast((item) => item.kind === 'state')
    answer.sending()
    keepChatDelivery(id, { ref, text: message, images: [], references: [], stageId: state?.stageId ?? 'pending', at: Date.now() })
    setText('')
    await sendChatDelivery(id, ref, surface.prepareSend)
    if (useChatDeliveries.getState()[id]?.some((each) => each.ref === ref && each.phase === 'failed')) return answer.failed()
    answer.done(t('OverviewStream.replied'))
    onSent?.()
  }
  // The Enter that takes a word from an input method is not the one that sends.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
    // Escape puts an empty box away; one with words in it is left alone.
    if (event.key === 'Escape' && onCancel && !text) {
      event.stopPropagation()
      onCancel()
    }
  }
  return (
    <form className="overview-reply" onSubmit={(event) => { event.preventDefault(); void send() }}>
      <input value={text} autoComplete="off" autoFocus={autoFocus} aria-label={name} placeholder={surface.sendBlocker ?? (sending ? t('OverviewStream.sending') : placeholder)}
        disabled={surface.sendBlocker !== null} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
      <button type="submit" aria-label={t('ChatComposer.send')} disabled={blocked || !text.trim()}><ArrowUpIcon /></button>
    </form>
  )
}

function useTakesReply(conversation: Conversation | undefined): boolean {
  const features = useCore((s) => s.rpc?.features) ?? NO_FEATURES
  const opening = useInitialMessages((messages) => Boolean(conversation && messages[conversation.id]))
  return conversation !== undefined && !opening && takesReply(conversation, features)
}

// What was written here and did not go through is in the chat, where it can be sent again.
function Undelivered({ id }: { id: string }) {
  const failed = useChatDeliveries((messages) => (messages[id] ?? NO_DELIVERIES).some((message) => message.phase === 'failed'))
  if (!failed) return null
  return (
    <ActionLine actions={<button type="button" className="button" onClick={() => openOverviewChat(id)}>{t('EnvironmentNotice.view')}</button>}>
      <p className="overview-failure" role="status">{t('OverviewStream.notDelivered')}</p>
    </ActionLine>
  )
}

function Reply({ item, conversation, name, answer }: { item: ActionableItem; conversation: Conversation | undefined; name: string; answer: RowAnswer }) {
  const open = useOpenChat(item.conversationId, item)
  const takes = useTakesReply(conversation)
  // The box comes when it is asked for: one open on every row says the same thing down the page.
  const [replying, setReplying] = useState(false)
  if (!takes || !conversation) {
    return <ActionLine actions={<button type="button" className="button" aria-label={t('OverviewStream.replyTo', { title: item.title })} onClick={() => open?.()}>{t('OverviewStream.reply')}</button>} />
  }
  return <>
    <Undelivered id={conversation.id} />
    {replying
      ? <ReplyInput conversation={conversation} placeholder={t('OverviewStream.replyPlaceholder', { name })} name={t('OverviewStream.replyTo', { title: item.title })} answer={answer} onCancel={() => setReplying(false)} autoFocus />
      : <ActionLine actions={<button type="button" className="button" aria-label={t('OverviewStream.replyTo', { title: item.title })} onClick={() => setReplying(true)}>{t('OverviewStream.reply')}</button>} />}
  </>
}

function Retry({ item, conversation, answer }: { item: ActionableItem; conversation: Conversation; answer: RowAnswer }) {
  const surface = useOverviewSurface(conversation)
  const connected = useCore((s) => s.rpc !== null)
  const [busy, setBusy] = useState(false)
  const retry = async () => {
    if (busy) return
    setBusy(true)
    answer.sending()
    const ready = await surface.prepareSend(true)
    setBusy(false)
    if (ready) answer.done(t('OverviewStream.retried'))
    else answer.failed()
  }
  return (
    <ActionLine actions={surface.sendBlocker ? respondTo(item)
      : <button type="button" className="button" disabled={busy || !connected} aria-label={t('OverviewStream.retry', { title: item.title })} onClick={() => void retry()}>{busy ? t('ConversationChat.restarting') : t('ChatContextMenu.retry')}</button>}>
      <p className="overview-failure">{t('OverviewStream.crashed', { code: conversation.lastExit?.code ?? 0 })}</p>
    </ActionLine>
  )
}

// What can be done about what waits, in the row itself.
export function WaitingActions({ item, conversation, items, name, answer }: { item: ActionableItem; conversation: Conversation | undefined; items: readonly ChatItem[]; name: string; answer: RowAnswer }) {
  const offer = itemOffer(item)
  const more = (item.request?.open ?? 1) - 1
  const asked = item.request && <p className={offer === 'approve' ? 'overview-command' : 'overview-asked'} title={item.request.title}>{item.request.title}</p>
  const others = more > 0 && <span className="overview-count">{t('OverviewView.more_1303', { more })}</span>
  if (offer === 'question' && conversation) return <Question item={item} conversation={conversation} items={items} answer={answer} />
  if (offer === 'reply') return <Reply item={item} conversation={conversation} name={name} answer={answer} />
  if (offer === 'retry' && conversation) return <Retry item={item} conversation={conversation} answer={answer} />
  if (offer === 'approve') return <ActionLine actions={<ApprovalActions item={item} answer={answer} />}>{asked}{others}</ActionLine>
  if (offer === 'plan') return <ActionLine actions={<OpenButton item={item} label={t('ConversationView.viewPlan')} name={t('OverviewView.respond', { value1: item.title })} />} />
  if (offer === 'review') return <ActionLine actions={<button type="button" className="button" aria-label={t('OverviewStream.reviewTask', { title: item.title })} onClick={() => leaveOverview({ to: 'item', item })}>{t('OverviewStream.review')}</button>} />
  return <ActionLine actions={respondTo(item)}>{asked}{others}</ActionLine>
}

// A run that failed with nothing to answer: the page that lists it says the rest. Dismissed, it stays
// in that page's history and no longer waits on the user.
export function FailedRunActions({ row, kind, answer, onSeen }: { row: HostRow; kind: string; answer: RowAnswer; onSeen: () => void }) {
  const host = useHostKey()
  const connected = useCore((s) => s.rpc !== null)
  const dismissable = useCore((s) => s.rpc?.features.includes('schedule-dismiss') ?? false)
  const [busy, setBusy] = useState(false)
  const schedule = row.kind === 'schedule' ? row.scheduleId : undefined
  const dismiss = async () => {
    if (busy) return
    if (schedule) {
      setBusy(true)
      answer.sending()
      const dismissed = await dismissSchedule(host, schedule)
      setBusy(false)
      if (!dismissed) return answer.failed()
    } else onSeen()
    answer.done(t('OverviewStream.dismissed'))
  }
  return (
    <ActionLine actions={<>
      {(schedule ? dismissable : row.routineId) && <button type="button" className="button ghost" disabled={busy || !connected} aria-label={t('OverviewStream.dismissRun', { title: row.title })} onClick={() => void dismiss()}>{t('OverviewStream.dismiss')}</button>}
      <button type="button" className="button" aria-label={t('OverviewView.viewFailed', { value1: kind, value2: row.title })}
        onClick={() => leaveOverview({ to: schedule ? 'schedules' : 'routines', host })}>{schedule ? t('OverviewView.goToSchedules') : t('EnvironmentNotice.view')}</button>
    </>}>
      {row.detail && <p className="overview-asked">{row.detail}</p>}
    </ActionLine>
  )
}

export function UnreadActions({ row, conversation, answer, onSeen }: { row: HostRow; conversation: Conversation | undefined; answer: RowAnswer; onSeen: () => void }) {
  const [replying, setReplying] = useState(false)
  const takes = useTakesReply(conversation)
  const seen = () => {
    answer.done(t('OverviewStream.read'))
    onSeen()
  }
  return <>
    {conversation && <Undelivered id={conversation.id} />}
    {replying && conversation && takes
      ? <ReplyInput conversation={conversation} placeholder={t('OverviewStream.followUpPlaceholder')} name={t('OverviewStream.replyTo', { title: row.title })} answer={answer} onSent={onSeen} onCancel={() => setReplying(false)} autoFocus />
      : <ActionLine actions={<>
          {conversation && takes && <button type="button" className="button ghost" aria-label={t('OverviewStream.followUpOn', { title: row.title })} onClick={() => setReplying(true)}>{t('OverviewStream.followUp')}</button>}
          <button type="button" className="button" aria-label={t('OverviewView.markAsRead_1291', { value1: row.title })} onClick={seen}>{t('OverviewStream.read')}</button>
        </>}>{row.detail && <p className="overview-asked">{row.detail}</p>}</ActionLine>}
  </>
}
