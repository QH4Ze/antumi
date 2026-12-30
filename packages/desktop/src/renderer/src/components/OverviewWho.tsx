import { useMemo } from 'react'
import { useCore, useHostKey } from '../core-store'
import { getLanguage, localized, t } from '../i18n'
import { agentLabel } from '../labels'
import type { OverviewRow } from '../overview'
import { rowChat } from '../overview-stream'
import { conversationActivity, latestSquadRun, taskActivity, type WorkActivity } from '../work-activity'
import { ProfileAvatar } from './AgentAvatar'
import { RowHostMark } from './HostMark'
import { AgentIcon, BoardIcon, ChatIcon, ClockIcon, RefreshIcon, SquadIcon } from './icons'
import { primaryProjectName } from './ProjectPicker'

export const KIND_ICON = { task: BoardIcon, conversation: ChatIcon, squad: SquadIcon, routine: RefreshIcon, schedule: ClockIcon }
export const KIND_LABEL = localized(() => ({ task: t('GitInspector.task'), conversation: t('BrowserPanel.conversation'), squad: t('NewTaskDialog.developmentSquad'), routine: t('OverviewView.routines'), schedule: t('OverviewView.schedules') }))

export function rowTaskId(row: OverviewRow): string | null {
  return row.kind === 'task' || row.kind === 'squad' ? row.key.slice('task:'.length) : null
}

// Who is at work on a running row, said as on the board.
export function useRowActivity(row: OverviewRow): WorkActivity | null {
  const taskId = rowTaskId(row)
  const task = useCore((s) => (taskId ? s.tasks[taskId] : undefined))
  const conversation = useCore((s) => (row.conversationId ? s.conversations[row.conversationId] : undefined))
  const conversations = useCore((s) => s.conversations)
  const runs = useCore((s) => s.squadRuns)
  return useMemo(() => task ? taskActivity(task, conversations, runs)
    : conversation ? conversationActivity(conversation, conversation.agent) : null, [task, conversation, conversations, runs, getLanguage()])
}

function useRowTeam(row: OverviewRow) {
  const taskId = rowTaskId(row)
  return useCore((s) => {
    const squadId = taskId ? s.tasks[taskId]?.squadId : null
    return squadId ? s.squads[squadId] ?? (taskId ? latestSquadRun(taskId, s.squadRuns)?.squad : undefined) : undefined
  })
}

function useRowProfile(row: OverviewRow) {
  const chat = rowChat(row)
  return useCore((s) => (chat ? s.conversations[chat]?.profile ?? null : null))
}

// What it goes by: the team, the saved agent, or the agent itself.
export function useRowName(row: OverviewRow): string {
  const team = useRowTeam(row)
  const profile = useRowProfile(row)
  return team?.name ?? profile?.name ?? (row.agent ? agentLabel(row.agent) : '')
}

// Who a row is about, in the ring that says how it stands. A team shows its members' agents, one of
// each; anything else its saved agent's face or the agent's own mark, or what kind of thing it is.
export function OverviewWho({ row, glyph, state }: { row: OverviewRow; glyph: 'awaiting' | 'failed' | 'unseen' | 'running' | 'idle'; state: string }) {
  const team = useRowTeam(row)
  const profile = useRowProfile(row)
  const name = useRowName(row)
  const agents = team ? [...new Set(team.members.map((member) => member.agent))].slice(0, 3) : []
  const agent = agents[0] ?? row.agent
  const Kind = KIND_ICON[row.kind]
  return (
    <span className="agent-status-mark overview-who" data-glyph={glyph} role="img" aria-label={[KIND_LABEL[row.kind], name, state].filter(Boolean).join(' · ')}>
      {agents.length > 1 ? <span className="overview-avatar-stack">{agents.map((each) => <AgentIcon key={each} agent={each} />)}</span>
        : profile && !team ? <ProfileAvatar profile={profile} />
        : agent ? <AgentIcon agent={agent} /> : <Kind />}
      {glyph !== 'idle' && <span className="agent-status-ring" aria-hidden="true" />}
    </span>
  )
}

// Under or beside a title: whose it is, or what kind of thing, and the project.
export function OverviewWhere({ row }: { row: OverviewRow }) {
  const host = useHostKey()
  const name = useRowName(row)
  return (
    <span className="overview-where">
      {(row.kind !== 'conversation' || !name) && <span>{KIND_LABEL[row.kind]}</span>}
      {name && <span className="overview-where-name">{name}</span>}
      {row.projectPaths.length > 0 && <span className="overview-project" title={row.projectPaths.join('\n')}>{primaryProjectName(host, row.projectPaths)}</span>}
      <RowHostMark />
    </span>
  )
}
