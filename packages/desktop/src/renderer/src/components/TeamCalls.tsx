import { TeamOrbit } from './TeamOrbit'
import { useEffect, useRef, useState } from 'react'
import { squadCallOpen, squadCallState, teamCallsWaitingOnUser, type SquadCall, type SquadMember } from '@antumi/protocol'
import { selectTask, useCore, usePerform } from '../core-store'
import { useWindow } from '../window-store'
import { useTeamCalls } from '../team-calls'
import { t } from '../i18n'
import { AgentIcon, CheckIcon, ClockIcon, CloseIcon, InboxIcon, PauseIcon, WarningIcon } from './icons'
import { ProfileAvatar } from './AgentAvatar'
import { useJustFinished } from '../chat-motion'
import { teamBadge } from '../squad-badge'
import { badgeStyle, SquadMark, TeamBadge } from './TeamBadge'
import { Spinner } from './Spinner'
import { DelegationDelivery } from './DelegationDelivery'
import './agent-calls.css'
import './chat-delegation.css'
import './team-call.css'

const STATE = {
  completed: 'AgentProfiles.callState.completed', queued: 'TeamCalls.queued', starting: 'TeamCalls.starting', running: 'TeamCalls.running', awaiting: 'TeamCalls.awaiting',
  paused: 'TeamCalls.paused', review: 'TeamCalls.review', failed: 'TeamCalls.failed', cancelled: 'TeamCalls.cancelled'
} as const

const stateIcons = { queued: ClockIcon, awaiting: WarningIcon, paused: PauseIcon, review: InboxIcon, completed: CheckIcon, failed: WarningIcon, cancelled: CloseIcon }

function TeamRoster({ call, waiting }: { call: SquadCall; waiting: Set<string> }) {
  const { members, leaderId } = call.squad
  const leader = members.find((member) => member.id === leaderId)
  const others = members.filter((member) => member.id !== leaderId)
  const face = (member: SquadMember) => (
    <span key={member.id} className="team-call-face" data-waiting={waiting.has(member.id) || undefined}
      title={member.id === leaderId ? t('SquadWorkPanel.leader') + ' · ' + member.name : member.name}>
      {member.profileId ? <ProfileAvatar profile={{ id: member.profileId, agent: member.agent }} /> : <AgentIcon agent={member.agent} />}
    </span>
  )
  return <span className="team-call-roster" aria-label={members.map((member) => member.name).join(' · ')} role="img">
    {leader && face(leader)}
    <span className="team-call-line" />
    {others.slice(0, 4).map(face)}
    {others.length > 4 && <span className="team-call-face" title={others.slice(4).map((member) => member.name).join(' · ')}>+{others.length - 4}</span>}
  </span>
}

export function TeamCallCard({ call, detail = false }: { call: SquadCall; detail?: boolean }) {
  const perform = usePerform()
  const [cancelling, setCancelling] = useState(false)
  const focused = useWindow((state) => state.agentCallFocus === call.id)
  const record = useRef<HTMLElement>(null)
  useEffect(() => { if (detail && focused) record.current?.scrollIntoView({ block: 'nearest' }) }, [detail, focused])
  const state = squadCallState(call)
  const working = call.state === 'running' || call.state === 'starting'
  const finished = useJustFinished(squadCallOpen(call)) && (state === 'review' || state === 'completed')
  const badge = teamBadge(call.squad)
  const waiting = teamCallsWaitingOnUser([call])
  const StatusIcon = state === 'starting' || state === 'running' ? null : stateIcons[state]
  const status = <>{StatusIcon ? <StatusIcon /> : <Spinner label={t(STATE[state])} />}{t(STATE[state])}</>
  const taskExists = useCore((state) => Boolean(state.tasks[call.taskId]))
  const cancel = async () => {
    setCancelling(true)
    await perform((rpc) => rpc.call('squadCalls.cancel', { id: call.parentId, callId: call.id }))
    setCancelling(false)
  }
  const actions = <>
    <button type="button" className="link-button" disabled={!taskExists} onClick={() => selectTask(call.taskId)}>{t('TeamCalls.openTask')}</button>
    {squadCallOpen(call) && <button type="button" className="link-button" disabled={cancelling} onClick={() => void cancel()}>{t('AgentProfiles.cancelCall')}</button>}
  </>
  const showOrbit = working || finished || state === 'awaiting' || state === 'paused'
  const waitingIds = new Set(waiting.map(({ member }) => member.id))
  const attention = waiting.length > 0 && <p className="team-call-waiting">
    {t('TeamCalls.awaiting')} · {waiting.map(({ member }) => member.name).join(' · ')}
  </p>
  if (!detail) return <article className="chat-delegation" style={badgeStyle(badge.color)} data-team-call-id={call.id} data-state={state} data-active={working || undefined} data-finished={finished || undefined}>
    <header className="chat-delegation-header">
      {!showOrbit && <TeamBadge badge={badge} />}
      <span className="chat-delegation-heading">
        <strong title={call.squad.name}>{call.squad.name}</strong>
        <span>{t('Squads.totalPeople', { count: call.squad.members.length })}</span>
      </span>
      <span className="chat-delegation-state" role="status">{status}</span>
    </header>
    {showOrbit && <TeamOrbit call={call} waiting={waitingIds} finished={finished} />}
    {attention}
    <p className="chat-delegation-goal" title={call.instruction}>{call.instruction}</p>
    {call.error && <p className="chat-delegation-error">{call.error}</p>}
    {call.result && <div className="chat-delegation-preview"><InboxIcon /><p>{call.result}</p></div>}
    <DelegationDelivery id={call.parentId} callId={call.id} />
    <footer className="chat-delegation-footer">
      <div className="chat-delegation-actions">{actions}</div>
      {!showOrbit && <TeamRoster call={call} waiting={waitingIds} />}
    </footer>
  </article>
  return <article ref={record} className="delegation-record" data-team-call-id={call.id}>
    <div className="delegation-record-head"><SquadMark squad={call.squad} /><strong title={call.squad.name}>{call.squad.name}</strong><span className="delegation-status" data-state={state}>{status}</span></div>
    {attention}
    <details className="delegation-instruction"><summary>{call.instruction}</summary><p>{call.instruction}</p></details>
    {detail && call.result && <details className="delegation-result" open={focused || undefined}><summary>{t('AgentProfiles.result')}</summary><p>{call.result}</p></details>}
    {call.error && <p className="modal-error" role="status">{call.error}</p>}
    <DelegationDelivery id={call.parentId} callId={call.id} />
    <footer className="delegation-record-actions">{actions}</footer>
  </article>
}

export function TeamCalls({ conversationId }: { conversationId: string }) {
  const { calls, error } = useTeamCalls(conversationId)
  const focused = useWindow((state) => state.agentCallFocus)
  if (!calls?.length && !error) return null
  return <section className="delegation-team"><header className="delegation-panel-header"><h3>{t('TeamCalls.title')}</h3></header>
    {error && <p className="modal-error">{error}</p>}
    <ol className="delegation-list">{[...(calls ?? [])].sort((a, b) => b.createdAt - a.createdAt).map((call) => <li className="delegation-item" key={call.id} data-focused={call.id === focused || undefined}><TeamCallCard call={call} detail /></li>)}</ol>
  </section>
}
