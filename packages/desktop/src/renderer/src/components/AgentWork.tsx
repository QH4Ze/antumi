import { lazy, Suspense, useId, useState, type ReactNode } from 'react'
import { channelPlatform, type AgentProfile, type AgentWork as Work, type Conversation } from '@antumi/protocol'
import { agentUpcoming, agentWaiting, agentWorking, useAgentFacts, workingOn, type AgentFacts, type AgentUpcoming, type AgentWaiting } from '../agent-status'
import { suggestionCount, usePatrolSuggestions } from '../agent-suggestions'
import { workCallText, workHandedOutText, workListed, workRunText } from '../agent-work'
import { conversationState, timeAgo } from '../conversation-state'
import { openConversationTarget, selectConversation, selectTask, useCore, useHostKey } from '../core-store'
import { setRoutinesOpen } from '../window-store'
import { t } from '../i18n'
import { reasonText, STATUS_LABEL } from '../labels'
import { todoKey } from '../overview-todos'
import { scheduleText } from '../routines'
import { cancelSchedule, scheduleTime } from '../schedules'
import { useNow } from '../usage-format'
import { InfoTip } from './InfoTip'
import { StatusIcon } from './StatusIcon'
import { TodoLineView } from './TodoLineView'
import { BookmarkIcon, ChannelPlatformIcon, ChevronRightIcon, ClockIcon, CloseIcon } from './icons'
import './agent-work.css'

// What a saved agent has on its hands, in its own page (agentProfiles.work, with what this window
// knows of its conversations). Its routines and their runs are in its routines' section, its
// threads on chat platforms in its platforms' one. Each row opens what it names.

const AgentAsk = lazy(() => import('./AgentAsk').then((module) => ({ default: module.AgentAsk })))

type Ask = NonNullable<Work['asks']>[number]

// What ended piles up; the latest few say enough until more are asked for.
const DONE_SHOWN = 5

export function Group({ title, tip, count, waiting, className, children }: { title: string; tip?: string; count: number; waiting?: boolean; className?: string; children: ReactNode }) {
  const headingId = useId()
  return <section className={['agent-work-group', className].filter(Boolean).join(' ')} data-waiting={waiting || undefined} aria-labelledby={headingId}>
    <header><h4 id={headingId}>{title}{tip && <InfoTip text={tip} />}</h4><span className="agent-work-group-meta">{count}</span></header>
    <ul>{children}</ul>
  </section>
}

function TaskRow({ task, now }: { task: Work['tasks'][number]; now: number }) {
  return <li><button type="button" className="agent-work-row" onClick={() => selectTask(task.id)}>
    <StatusIcon status={task.status} decorative />
    <span className="agent-work-title">{task.title}</span>
    {task.via === 'channel' && <span className="agent-work-tag">{t('AgentWork.fromChannel')}</span>}
    <span className="agent-work-state" data-waiting={task.awaitingInput || undefined}>{task.awaitingInput ? t('AgentWork.awaiting') : STATUS_LABEL[task.status]}</span>
    <span className="agent-work-time">{timeAgo(task.updatedAt, now)}</span>
  </button></li>
}

function CallRow({ call, now }: { call: Work['calls'][number]; now: number }) {
  // Its own conversation once it has one; until then, the one that asked.
  const opens = useCore((s) => (call.conversationId && s.conversations[call.conversationId] ? call.conversationId : s.conversations[call.parentId] ? call.parentId : null))
  return <li><button type="button" className="agent-work-row" disabled={opens === null} onClick={() => selectConversation(opens)}>
    <span className="agent-work-body">
      <span className="agent-work-title">{call.instruction}</span>
      {call.parentTitle && <span className="agent-work-detail">{t('AgentWork.askedBy', { title: call.parentTitle })}</span>}
    </span>
    <span className="agent-work-state" data-waiting={call.state === 'awaiting' || undefined}>{workCallText(call.state)}</span>
    <span className="agent-work-time">{timeAgo(call.updatedAt, now)}</span>
  </button></li>
}

export function RunRow({ run, now }: { run: Work['runs'][number]; now: number }) {
  const host = useHostKey()
  const conversation = useCore((s) => (run.conversationId && s.conversations[run.conversationId] ? run.conversationId : null))
  const why = run.outcome !== 'completed' && run.error ? reasonText(run.error, run.error) : null
  const said = why ?? (run.quiet ? t('ConversationChat.nothingToSay') : run.result?.trim().split('\n')[0])
  // A run that left no conversation is read on the routines page.
  return <li><button type="button" className="agent-work-row" onClick={() => (conversation ? selectConversation(conversation) : setRoutinesOpen(true, 'routines', host))}>
    <span className="agent-work-title">{run.title}{said && <span className="agent-work-said" title={why ?? (run.quiet ? said : run.result)}>{said}</span>}</span>
    <span className="agent-work-state" data-waiting={(run.status === 'started' && run.outcome === 'awaiting') || undefined}>{workRunText(run)}</span>
    <span className="agent-work-time">{timeAgo(run.at, now)}</span>
  </button></li>
}

// A thread an asker holds with it on a chat platform, opened for the agent there (channels: open).
export function ThreadRow({ thread, now }: { thread: NonNullable<Work['threads']>[number]; now: number }) {
  const listed = useCore((s) => Boolean(s.conversations[thread.conversationId]))
  const platform = channelPlatform(thread.platform).label
  return <li><button type="button" className="agent-work-row" disabled={!listed} onClick={() => selectConversation(thread.conversationId)}>
    <span className="agent-work-platform" role="img" aria-label={platform} title={platform}><ChannelPlatformIcon platform={thread.platform} /></span>
    <span className="agent-work-body">
      <span className="agent-work-title">{thread.title}</span>
      <span className="agent-work-detail">{t('ChannelConversation.origin', { platform, asker: thread.asker, place: thread.place })}</span>
    </span>
    {(thread.awaiting || thread.working) && <span className="agent-work-state" data-waiting={thread.awaiting || undefined}>{t(thread.awaiting ? 'AgentWork.awaiting' : 'AgentWork.running')}</span>}
    <span className="agent-work-time">{timeAgo(thread.updatedAt, now)}</span>
  </button></li>
}

// A task, team or delegation one of its conversations handed out: its board task, else the
// member's conversation, else the conversation that handed it out.
function HandedOutRow({ item, now }: { item: NonNullable<Work['handedOut']>[number]; now: number }) {
  const opens = useCore((s) => (item.conversationId && s.conversations[item.conversationId] ? item.conversationId : s.conversations[item.parentId] ? item.parentId : null))
  return <li><button type="button" className="agent-work-row" disabled={!item.taskId && opens === null} onClick={() => (item.taskId ? selectTask(item.taskId) : selectConversation(opens))}>
    <span className="agent-work-body">
      <span className="agent-work-title">{item.title}</span>
      <span className="agent-work-detail">{t('AgentWork.handedOutTo', { name: item.name, title: item.parentTitle })}</span>
    </span>
    <span className="agent-work-state" data-waiting={item.waits === 'owner' || item.waits === 'review' || undefined}>{workHandedOutText(item.waits)}</span>
    <span className="agent-work-time">{timeAgo(item.updatedAt, now)}</span>
  </button></li>
}

// Its home goes by what it is: its title is the agent's own name, which heads the page.
const titleOf = (conversation: Conversation, home: string | null | undefined) => conversation.id === home ? t('AgentHome.title') : conversation.title

// A question or a proposal one of its conversations left, answered here as it is in the chat; the
// way there beside it. Without its card (an older core), the row alone leads there.
function WaitingRow({ item, home, asks, now }: { item: AgentWaiting; home: string | null; asks: readonly Ask[]; now: number }) {
  const { target } = item
  const open = () => target.kind === 'task' ? selectTask(target.id) : target.kind === 'conversation' ? openConversationTarget(target.id) : undefined
  const conversation = useCore((s) => target.kind === 'conversation' ? s.conversations[target.id] : undefined)
  const title = conversation && titleOf(conversation, home)
  return <li>
    <button type="button" className="agent-work-row" onClick={open}>
      <span className="agent-work-body">
        <span className="agent-work-title">{asks.length > 0 ? title ?? item.title : item.title ?? title}</span>
        {asks.length === 0 && title && title !== item.title && <span className="agent-work-detail">{t('AgentWork.askedBy', { title })}</span>}
      </span>
      <span className="agent-work-state" data-waiting="">{item.label}</span>
      <span className="agent-work-time">{timeAgo(item.updatedAt, now)}</span>
    </button>
    {asks.length > 0 && <Suspense fallback={null}>{asks.map(({ conversationId, item: card }) => <AgentAsk key={card.id} conversationId={conversationId} item={card} />)}</Suspense>}
  </li>
}

// A conversation of its own at work: its home, a chat, a routine's run.
function WorkingRow({ profileId, facts, conversation, now }: { profileId: string; facts: AgentFacts; conversation: Conversation; now: number }) {
  const doing = workingOn(profileId, facts, conversation)
  return <li><button type="button" className="agent-work-row" onClick={() => openConversationTarget(conversation.id)}>
    <span className="agent-work-body">
      <span className="agent-work-title">{titleOf(conversation, facts.home)}</span>
      {doing && doing !== conversation.title && <span className="agent-work-detail">{doing}</span>}
    </span>
    <span className="agent-work-state">{conversationState(conversation).label}</span>
    <span className="agent-work-time">{timeAgo(conversation.updatedAt, now)}</span>
  </button></li>
}

function UpcomingRow({ item, now }: { item: AgentUpcoming; now: number }) {
  const host = useHostKey()
  const [busy, setBusy] = useState(false)
  const at = scheduleTime(item.at, now)
  const note = item.kind === 'wake' ? item.note.trim().split('\n')[0] : null
  const cancel = async (id: string) => {
    setBusy(true)
    await cancelSchedule(host, id)
    setBusy(false)
  }
  return <li className="agent-work-line">
    <button type="button" className="agent-work-row" onClick={() => item.kind === 'wake' ? openConversationTarget(item.conversationId) : setRoutinesOpen(true, 'routines', host)}>
      <ClockIcon />
      <span className="agent-work-title" title={item.kind === 'wake' ? item.note : undefined}>{item.kind === 'wake' ? note || t('AgentWork.wakeUp') : item.routine.title}</span>
      <span className="agent-work-state">{item.kind === 'wake' ? t('AgentWork.wakeUp') : scheduleText(item.routine.schedule)}</span>
      <time className="agent-work-time" dateTime={new Date(item.at).toISOString()}>{at}</time>
    </button>
    {item.kind === 'wake' && <button type="button" className="tool-button" disabled={busy} aria-label={t('AgentWork.cancelWake', { at })} data-tooltip={t('AgentWork.cancelWake', { at })} onClick={() => void cancel(item.run.id)}><CloseIcon /></button>}
  </li>
}

// Everything of the agent's in one place, most pressing first: what waits on the user, what it is
// at, what is booked, what its patrols suggest, and what lately ended. A part with nothing in it is
// left out. memories: how many entries of its memory wait, which onMemory leads to.
export function AgentWork({ profile, work, memories = 0, onMemory }: { profile: AgentProfile; work: Work | null; memories?: number; onMemory?: () => void }) {
  const headingId = useId()
  const now = useNow(60_000)
  const [allDone, setAllDone] = useState(false)
  const facts = useAgentFacts(profile)
  const suggestions = usePatrolSuggestions(now).get(profile.id) ?? []
  const upcoming = agentUpcoming(profile.id, facts)
  const listed = work && workListed(work, agentWaiting(profile.id, facts), agentWorking(profile.id, facts))
  const asksOf = (item: AgentWaiting) => work?.asks?.filter((ask) => item.kind === 'conversation' && ask.conversationId === item.key) ?? []
  const row = !listed ? null : {
    waiting: listed.waiting.length + listed.heldOut.length + Number(memories > 0),
    underWay: listed.tasks.length + listed.calls.length + listed.handedOut.length + listed.conversations.length
  }
  const empty = row && row.waiting + row.underWay + upcoming.length + suggestions.length + (listed?.finished.length ?? 0) === 0
  return <section className="agent-work" aria-labelledby={headingId}>
    <div className="profile-editor-section-heading">
      <h3 id={headingId}>{t('ProfileEditor.work')}</h3>
      {row && (row.waiting > 0 || row.underWay > 0) && <p>{t('AgentWork.summary', row)}</p>}
    </div>
    {!listed || !row ? <p className="agent-work-empty muted">{t('DashboardPanel.loading')}</p>
      : empty ? <p className="agent-work-empty">{t('AgentWork.empty')}</p> : <>
        {row.waiting > 0 && <Group title={t('AgentWork.waiting')} count={row.waiting} waiting>
          {listed.waiting.map((item) => <WaitingRow key={item.key} item={item} home={facts.home ?? null} asks={asksOf(item)} now={now} />)}
          {listed.heldOut.map((item) => <HandedOutRow key={`${item.kind}:${item.id}`} item={item} now={now} />)}
          {memories > 0 && <li><button type="button" className="agent-work-row" onClick={onMemory}>
            <BookmarkIcon /><span className="agent-work-title">{t('AgentMemories.callWaiting', { count: memories })}</span><ChevronRightIcon />
          </button></li>}
        </Group>}
        {row.underWay > 0 && <Group title={t('AgentWork.underWay')} count={row.underWay}>
          {listed.conversations.map((conversation) => <WorkingRow key={conversation.id} profileId={profile.id} facts={facts} conversation={conversation} now={now} />)}
          {listed.tasks.map((task) => <TaskRow key={task.id} task={task} now={now} />)}
          {listed.calls.map((call) => <CallRow key={call.id} call={call} now={now} />)}
          {listed.handedOut.map((item) => <HandedOutRow key={`${item.kind}:${item.id}`} item={item} now={now} />)}
        </Group>}
        {upcoming.length > 0 && <Group title={t('AgentWork.upcoming')} count={upcoming.length}>{upcoming.map((item) => <UpcomingRow key={item.key} item={item} now={now} />)}</Group>}
        {suggestions.length > 0 && <Group title={t('AgentWork.suggestions')} tip={t('AgentWork.suggestionsHint')} count={suggestionCount(suggestions)} className="agent-work-suggestions">
          {suggestions.flatMap((entry) => entry.lines.map((line) => <TodoLineView key={todoKey(line.conversationId, line.groupId, line.item.id)} entry={entry} line={line} />))}
        </Group>}
        {listed.finished.length > 0 && <Group title={t('AgentWork.finished')} count={listed.finished.length}>
          {(allDone ? listed.finished : listed.finished.slice(0, DONE_SHOWN)).map((item) => item.kind === 'task' ? <TaskRow key={item.task.id} task={item.task} now={now} /> : <RunRow key={item.run.id} run={item.run} now={now} />)}
          {!allDone && listed.finished.length > DONE_SHOWN && <li className="agent-work-more"><button type="button" className="link-button" onClick={() => setAllDone(true)}>{t('AgentWork.showAll', { count: listed.finished.length })}</button></li>}
        </Group>}
      </>}
  </section>
}
