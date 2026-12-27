import { useEffect, useState } from 'react'
import { OrbitRings, OrbitTracks, orbitPattern, orbitPosition, orbitRoute, radialRoute } from './OrbitTracks'
import { squadWorkActive, type SquadCall, type SquadMember, type SquadWork } from '@antumi/protocol'
import { useCore } from '../core-store'
import { t } from '../i18n'
import { memberConversationProgress } from '../squad-progress'
import { teamBadge } from '../squad-badge'
import { ProfileAvatar } from './AgentAvatar'
import { AgentIcon, CheckIcon, ClockIcon, WarningIcon } from './icons'
import { TeamBadge } from './TeamBadge'
import './team-orbit.css'

type State = SquadWork['state'] | 'idle'

function memberState(works: SquadWork[], waiting: boolean): State {
  if (waiting) return 'awaiting'
  return works.findLast(squadWorkActive)?.state ?? works.find((work) => work.state === 'queued')?.state ?? works.at(-1)?.state ?? 'idle'
}

const priority = { awaiting: 0, running: 1, starting: 1, failed: 2, queued: 3, completed: 4, idle: 5, cancelled: 6 }

function Node({ member, state, x, y, index, leader = false }: { index?: number; member: SquadMember; state: State; x: number; y: number; leader?: boolean }) {
  const label = leader ? t('SquadWorkPanel.leader') : member.name
  const active = state === 'running' || state === 'starting'
  const Status = state === 'completed' ? CheckIcon : state === 'awaiting' || state === 'failed' ? WarningIcon : state === 'queued' ? ClockIcon : null
  const title = [leader && label, member.name, state !== 'idle' && t(STATE[state])].filter(Boolean).join(' · ')
  return <span className="orbit-node" data-index={index} data-leader={leader || undefined} data-state={state} data-waiting={state === 'awaiting' || undefined} style={{ left: x + '%', top: y + '%' }} title={title} role="img" aria-label={title}>
    <span className="orbit-face">
      {member.profileId ? <ProfileAvatar profile={{ id: member.profileId, agent: member.agent }} /> : <AgentIcon agent={member.agent} />}
      {Status && <span className="orbit-status"><Status /></span>}
    </span>
    <span className="orbit-name">{label}</span>
    {active && <span className="orbit-wave"><i /><i /><i /><i /><i /></span>}
  </span>
}

const STATE = {
  idle: 'SquadWorkPanel.idle', completed: 'AgentProfiles.callState.completed',
  awaiting: 'TeamCalls.awaiting', failed: 'TeamCalls.failed', queued: 'SquadWorkPanel.queued',
  starting: 'SquadWorkPanel.preparing', running: 'SquadWorkPanel.working', cancelled: 'TeamCalls.cancelled'
} as const

type Entry = { member: SquadMember; state: State }

function MemberList({ entries }: { entries: Entry[] }) {
  return <div className="orbit-list">
    <strong>{t('TeamCalls.allMembers')}</strong>
    <ul>{entries.map(({ member, state }, index) => <li key={member.id} data-state={state}>
      <span title={member.name}>{index === 0 && member.name !== t('SquadWorkPanel.leader') ? t('SquadWorkPanel.leader') + ' · ' : ''}{member.name}</span>
      <span>{t(STATE[state])}</span>
    </li>)}</ul>
  </div>
}

function OuterStars({ entries }: { entries: Entry[] }) {
  return <>{entries.map(({ member, state }, index) => {
    // Leave the lower name labels clear, even when they fill their allotted width.
    const angle = (index === 0 ? 90 : 155 + 230 * (index - 1) / (entries.length - 2)) * Math.PI / 180
    const title = member.name + ' · ' + t(STATE[state])
    return <span key={member.id} className="orbit-star" data-state={state} title={title} role="img" aria-label={title}
      style={{ left: 50 + 43 * Math.cos(angle) + '%', top: 46 + 41 * Math.sin(angle) + '%' }} />
  })}</>
}

export function TeamOrbit({ call, waiting, finished }: { call: SquadCall; waiting: Set<string>; finished: boolean }) {
  const run = useCore((s) => call.runId ? s.squadRuns[call.runId] : undefined)
  const { leaderId, members } = call.squad
  const leader = members.find((member) => member.id === leaderId)
  const byMember = new Map<string, SquadWork[]>()
  for (const work of run?.works ?? []) {
    const list = byMember.get(work.memberId) ?? []
    list.push(work)
    byMember.set(work.memberId, list)
  }
  const others = members.filter((member) => member.id !== leaderId).map((member) => ({
    member, state: memberState(byMember.get(member.id) ?? [], waiting.has(member.id))
  }))
  const radial = others.length > 3
  const layered = others.length > 7
  const ranked = layered ? [...others].sort((a, b) => priority[a.state] - priority[b.state]) : others
  const visible = layered ? ranked.slice(0, 4) : ranked
  const outer = ranked.slice(visible.length)
  const [expanded, setExpanded] = useState(false)
  const leaderWaiting = waiting.has(leaderId)
  const leaderTurn = useCore((s) => expanded && run?.leaderConversationId
    ? memberConversationProgress(s.conversations[run.leaderConversationId])?.state : undefined)
  const leaderState = leaderWaiting ? 'awaiting' : leaderTurn ?? 'idle'
  const moving = (call.state === 'running' || call.state === 'starting') && run?.state !== 'paused'
  const pattern = orbitPattern(call.id)
  const [quiet, setQuiet] = useState(false)
  const activity = others.map(({ member, state }) => member.id + state).join()
  useEffect(() => {
    setQuiet(false)
    if (!moving) return
    const timer = setTimeout(() => setQuiet(true), 15_000)
    return () => clearTimeout(timer)
  }, [moving, activity, call.id])
  const nodes = visible.map((entry, i) => ({ ...entry, ...orbitPosition(others.length, i) }))
  const toggleLabel = t(expanded ? 'TeamCalls.backToOrbit' : 'TeamCalls.allMembers')
  return <div className="team-orbit" data-pattern={pattern} data-quiet={quiet || undefined} data-moving={moving || undefined}
    data-finished={finished || undefined} data-rows={Math.ceil(nodes.length / (radial ? 2 : 1))} data-radial={radial || undefined}>
    <div className="orbit-scene">
      {expanded && layered && leader ? <MemberList entries={[{ member: leader, state: leaderState }, ...others]} /> : <>
        <svg className="orbit-tracks" viewBox="0 0 500 200" fill="none" preserveAspectRatio="none" aria-hidden="true">
          {radial ? <OrbitRings layered={layered} /> : <OrbitTracks pattern={pattern} />}
          {nodes.map(({ member, state, x, y }, i) => {
            const d = radial ? radialRoute(x, y) : orbitRoute(pattern, y * 2)
            return <g key={member.id} className="orbit-route" data-state={state} data-index={i % 3}>
              <path d={d} />
              {(state === 'starting' || state === 'running' || state === 'completed') &&
                <path className="orbit-signal" d={d} pathLength="100" strokeLinecap="round" />}
            </g>
          })}
        </svg>
        <OuterStars entries={outer} />
        {leader && !radial && <Node member={leader} leader state={leaderWaiting ? 'awaiting' : 'idle'} x={19} y={46} />}
        <span className="orbit-hub" title={radial ? leader?.name : undefined}>
          <TeamBadge badge={teamBadge(call.squad)} />
          {radial && <span className="orbit-name">{t('SquadWorkPanel.leader')}</span>}
          {radial && leaderWaiting && <span className="orbit-status" data-waiting><WarningIcon /></span>}
        </span>
        {nodes.map((node, i) => <Node key={node.member.id} index={i % 3} {...node} />)}
      </>}
      {layered && <button type="button" className="orbit-more" aria-expanded={expanded} title={toggleLabel}
        aria-label={toggleLabel} onClick={() => setExpanded(!expanded)}>{expanded ? toggleLabel : '+' + outer.length}</button>}
    </div>
  </div>
}
