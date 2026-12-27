import { useContext, useEffect, useState } from 'react'
import { agentCallOpen, checkResumeAgentCall, goesSinceAsked, latestFollowUp, openQuestion, type AgentCall } from '@antumi/protocol'
import { callDoingText, openAgentCall, showAgentCalls } from '../agent-calls'
import { callAvatarMotion } from '../avatar-motion'
import { useJustFinished } from '../chat-motion'
import { workedFor } from '../chat-tools'
import { useCore, usePerform } from '../core-store'
import { useWindow } from '../window-store'
import { callModelText, worktreeStatusText } from '../delegation-worktree'
import { scopeDirs } from '../delegation-scope'
import { t } from '../i18n'
import { timeOfDay } from '../labels'
import { ChatCopyRegion } from './ChatCopyRegion'
import { ChatPaths } from './ChatToolCard'
import { useChatSurface } from './chat-surface'
import { useConversationPane } from './conversation-pane'
import { ProfileAvatar } from './AgentAvatar'
import { ChatIcon, CheckIcon, ClockIcon, CloseIcon, ForkIcon, WarningIcon } from './icons'
import { Spinner } from './Spinner'
import { AgentCallFollowUp } from './AgentCallFollowUp'
import { AgentCallResume } from './AgentCallResume'
import { DelegationDelivery } from './DelegationDelivery'
import { AgentCallMemoryCount, AgentCallMemoryNote } from './AgentCallMemory'
import { AgentCallQuestions, useCallQuestions } from './AgentCallQuestions'
import './chat-delegation.css'

// What a queued call waits for; one from a core that does not say is simply queued.
const QUEUED_HINT = {
  parent: 'AgentProfiles.waitingForParent',
  writer: 'AgentProfiles.waitingForWriter',
  capacity: 'AgentProfiles.waitingForCapacity',
  unknown: 'AgentProfiles.waitingToStart'
} as const

function DelegationTime({ call }: { call: AgentCall }) {
  const open = agentCallOpen(call)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!open) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [open])
  return <span className="chat-delegation-time" aria-live="off">{workedFor(Math.max(0, (open ? now : call.updatedAt) - (latestFollowUp(call)?.at ?? call.createdAt)))}</span>
}

// One member's card in a fan-out: who, what it was asked, how it stands. The caller and the line to
// it are the fan-out's (ChatDelegationGroup), and so is when it went out; the rest of the record,
// the full instruction and result, is in the inspector, so the card keeps its height.
export function ChatDelegationCard({ call, fresh = false }: { call: AgentCall; fresh?: boolean }) {
  const perform = usePerform()
  const surface = useChatSurface()
  const pane = useConversationPane()
  const [cancelling, setCancelling] = useState(false)
  const focused = useWindow((state) => state.agentCallFocus === call.id && (surface.inspector === 'task' ? state.inspectorOpen : state.conversationInspectorOpen))
  const active = call.state === 'running' || call.state === 'starting'
  const open = agentCallOpen(call)
  const finished = useJustFinished(open) && call.state === 'completed'
  const silentSince = useCore((state) => call.state === 'running' ? state.conversations[call.conversationId]?.chat?.silentSince : undefined)
  const doing = useCore((state) => call.state === 'running' ? state.conversations[call.conversationId]?.chat?.doing : undefined)
  const shorten = useContext(ChatPaths)
  const status = t(`AgentProfiles.callState.${call.state}`)
  const inspect = () => { pane?.focus(); showAgentCalls(surface.inspector, call.id) }
  // Whether it can go on where it stopped; core has the last word, with what changed since.
  const resumable = useCore((state) => state.rpc?.features.includes('agent-call-resume') ?? false) && call.workspace !== 'worktree' && checkResumeAgentCall(call, { readOnly: false }) === null
  // Waiting on its caller's answer rather than on the user's approval in its own conversation.
  const asking = useCallQuestions() && openQuestion(call) !== null
  const silent = silentSince !== undefined && !asking
  const activity = call.state === 'running' && !asking && !silent ? callDoingText(doing, shorten, call.worktree?.dir) : null
  const worktree = worktreeStatusText(call)
  const followUp = latestFollowUp(call)
  const goes = goesSinceAsked(call)
  const callerProjects = useCore((state) => state.conversations[call.parentId]?.projectPaths)
  const scope = scopeDirs(call, callerProjects ?? [])
  const cancel = async () => {
    if (cancelling) return
    setCancelling(true)
    await perform((rpc) => rpc.call('agentCalls.cancel', { id: call.parentId, callId: call.id }))
    setCancelling(false)
  }
  return <ChatCopyRegion text={[call.profile.name, call.instruction, followUp?.text, call.result, call.error].filter(Boolean).join('\n\n')}>
    <article className="chat-delegation" data-state={call.state} data-returned={call.delivered || undefined} data-active={active || undefined} data-fresh={fresh || undefined} data-finished={finished || undefined} data-focused={focused || undefined} data-call-id={call.id} aria-label={t('AgentProfiles.cardLabel', { name: call.profile.name })}>
      <header className="chat-delegation-header"><span className="chat-delegation-heading"><ForkIcon />{t('AgentProfiles.delegatedAgent')}</span><span className="chat-delegation-state" role="status">{active ? <Spinner label={status} /> : call.state === 'completed' ? <CheckIcon /> : call.state === 'awaiting' || call.state === 'failed' ? <WarningIcon /> : call.state === 'cancelled' ? <CloseIcon /> : <ClockIcon />}<span>{status}</span></span></header>
      <div className="chat-delegation-recipient"><span className="chat-delegation-avatar" data-line-end="" data-avatar-motion={callAvatarMotion(call, asking, finished)}><ProfileAvatar profile={call.profile} /></span><strong>{call.profile.name}</strong>{callModelText(call) && <span className="chat-delegation-model">{callModelText(call)}</span>}</div>
      <p className="chat-delegation-goal" title={call.instruction}>{call.instruction.split('\n').filter((line) => line.trim()).slice(0, 2).join(' · ')}</p>
      {followUp && <p className="chat-delegation-hint chat-delegation-doing" title={followUp.text}><span className="chat-delegation-badge">{t('AgentProfiles.followUp', { count: call.followUps?.length ?? 1 })}</span> {followUp.text}</p>}
      {worktree && <p className="chat-delegation-worktree" data-warn={worktree.warn || undefined}><span className="chat-delegation-badge">{t('AgentProfiles.worktreeBadge')}</span>{call.worktree && <span className="mono" title={call.worktree.dir}>{call.worktree.branch}</span>}{worktree.text && <span>{worktree.text}</span>}</p>}
      {scope && <p className="chat-delegation-worktree"><span className="chat-delegation-badge">{t('AgentProfiles.scopeBadge')}</span><span className="mono" title={call.scope?.join('\n')}>{scope.join(' · ')}</span></p>}
      {call.error ? <p className="chat-delegation-error">{call.error}</p> : call.result ? <div className="chat-delegation-preview">{call.state === 'completed' ? <CheckIcon /> : <ChatIcon />}<p>{call.result}</p></div> : <p className={silent ? 'chat-delegation-hint chat-delegation-waiting-note' : activity ? 'chat-delegation-hint chat-delegation-doing' : 'chat-delegation-hint'} title={activity ?? undefined}>{call.state === 'queued' ? t(QUEUED_HINT[call.waiting ?? 'unknown']) : asking ? t('AgentProfiles.questionWaiting') : call.state === 'awaiting' ? t('AgentProfiles.needsAttention') : call.state === 'starting' ? t('AgentProfiles.startingHint') : silent ? t('AgentProfiles.silenceHint', { time: timeOfDay(silentSince) }) : activity ? activity : open ? t('AgentProfiles.workingHint') : t('AgentProfiles.noResult')}</p>}
      <AgentCallQuestions call={call} name={call.profile.name} />
      <DelegationDelivery id={call.parentId} callId={call.id} />
      <footer className="chat-delegation-footer"><span className="chat-delegation-meta"><DelegationTime call={call} />{goes > 0 && <span className="chat-delegation-attempt">{t('AgentCallResume.attempt', { count: goes + 1 })}</span>}<AgentCallMemoryCount call={call} /></span><div className="chat-delegation-actions"><button type="button" className="link-button chat-delegation-details-link" aria-pressed={focused} onClick={inspect}>{t('AgentProfiles.details')}</button>{call.state === 'awaiting' && !asking && <button type="button" className="link-button" onClick={() => void openAgentCall(call)}>{t('AgentProfiles.handleRequest')}</button>}<AgentCallFollowUp call={call} />{resumable && <AgentCallResume call={call} inspector={surface.inspector} />}<AgentCallMemoryNote call={call} />{open && <button type="button" className="link-button" disabled={cancelling} onClick={() => void cancel()}>{t('AgentProfiles.cancelCall')}</button>}</div></footer>
    </article>
  </ChatCopyRegion>
}
