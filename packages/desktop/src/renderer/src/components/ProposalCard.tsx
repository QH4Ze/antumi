import { useState, type ReactNode } from 'react'
import { PROPOSAL_CREATE, proposalName, routineProfileRun, routineReads, type AgentKind, type ChatItem, type Proposal, type ProposalCard as Proposed, type RoutineHandoff, type RoutineTarget } from '@antumi/protocol'
import { useCore, useHostKey } from '../core-store'
import { t } from '../i18n'
import { agentLabel, reasonText } from '../labels'
import { routineRunnerLabel, scheduleText } from '../routines'
import { setRoutinesOpen } from '../window-store'
import { editAgentProfile, openAgentProfile } from '../agent-profile-editor-state'
import { effortLabel, modeLabel } from './ChatOptionsBar'
import { useResponder } from './ChatRequestCards'
import { ChevronRightIcon, ClockIcon, PersonIcon } from './icons'
import { RoutineEditor } from './RoutineEditor'

type QuestionItem = Extract<ChatItem, { kind: 'question' }>
type Fact = { label: string; value: ReactNode }
// A text this short shows without being opened.
const SHORT_CHARS = 240

// What an agent runs on, as its fields name it.
function useEngine() {
  const providers = useCore((s) => s.modelProviders)
  return (agent: AgentKind, { modelProvider, model, effort }: { modelProvider?: string | null; model?: string | null; effort?: string | null }) =>
    [agentLabel(agent), modelProvider && (providers.find(({ id }) => id === modelProvider)?.name ?? modelProvider), model, effort && effortLabel(effort)].filter(Boolean).join(' · ')
}

function useRoutineFacts() {
  const profiles = useCore((s) => s.agentProfiles)
  const squads = useCore((s) => s.squads)
  const mode = useCore((s) => s.chatSettings?.unattendedMode ?? 'bypass')
  const engine = useEngine()
  const unattended = (target: RoutineTarget) => {
    if (target.kind === 'new') return t(mode === 'bypass' ? 'ProposalCard.allowed' : 'ProposalCard.careful')
    const profile = profiles[target.profileId]
    if (!profile) return null
    const run = routineProfileRun(profile, target)
    const how = run.kind === 'waits' ? t('ProposalCard.waits', { mode: modeLabel(profile.agent, run.mode) }) : t('ProposalCard.allowed')
    return routineReads(profile, target) ? t('ProposalCard.reads', { mode: how }) : how
  }
  const handedTo = (handoff: RoutineHandoff) => handoff.kind === 'agent' ? agentLabel(handoff.agent)
    : (handoff.kind === 'profile' ? profiles[handoff.profileId]?.name : squads[handoff.squadId]?.name) ?? t('ProposalCard.agentGone')
  return ({ schedule, target, enabled, conversationMode, handoff }: Extract<Proposal, { kind: 'routine' }>['fields']): Fact[] => {
    const home = target.kind === 'profile' && target.into === 'home'
    const how = unattended(target)
    const conversation = home ? t('ProposalCard.home') : conversationMode === 'reuse' ? t('ProposalCard.reuse') : target.kind === 'profile' && target.noteHome ? t('ProposalCard.noted') : null
    return [
      { label: t('ProposalCard.when'), value: enabled === false ? t('ProposalCard.startsPaused', { when: scheduleText(schedule) }) : scheduleText(schedule) },
      { label: t('ProposalCard.runner'), value: target.kind === 'new' && target.agent !== 'auto' ? engine(target.agent, target) : target.kind === 'profile' && !profiles[target.profileId] ? t('ProposalCard.agentGone') : routineRunnerLabel({ target }, profiles) },
      ...(how ? [{ label: t('ProposalCard.unattended'), value: how }] : []),
      { label: t('ProposalCard.projects'), value: target.projectPaths.length ? target.projectPaths.map((path) => <span key={path} className="chat-proposal-path mono">{path}</span>) : t(home ? 'ProposalCard.homeProjects' : 'ProposalCard.noProjects') },
      ...(conversation ? [{ label: t('ProposalCard.conversation'), value: conversation }] : []),
      ...(handoff ? [{ label: t('ProposalCard.handoff'), value: t(handoff.kind !== 'squad' && handoff.autoStart !== false ? 'ProposalCard.handoffStarts' : 'ProposalCard.handoffKept', { name: handedTo(handoff) }) }] : []),
      ...(handoff?.instruction ? [{ label: t('ProposalCard.handoffNote'), value: handoff.instruction }] : [])
    ]
  }
}

function useAgentFacts() {
  const profiles = useCore((s) => s.agentProfiles)
  const squads = useCore((s) => s.squads)
  const engine = useEngine()
  const listed = (names: readonly string[]) => names.join(t('labels.listSeparator')) || t('ProposalCard.none')
  return (fields: Extract<Proposal, { kind: 'agent' }>['fields']): Fact[] => {
    const helpers = [...fields.callableProfiles.map((id) => profiles[id]?.name ?? id), ...fields.callableSquads.map((id) => squads[id]?.name ?? id)]
    return [
      ...(fields.description ? [{ label: t('ProposalCard.purpose'), value: fields.description }] : []),
      { label: t('ProposalCard.engine'), value: engine(fields.agent, fields) },
      { label: t('ProposalCard.files'), value: t(fields.capability === 'develop' ? 'ProposalCard.develops' : 'ProposalCard.readOnly') },
      ...(fields.skills ? [{ label: t('ProposalCard.skills'), value: listed(fields.skills.map((each) => `${each.repo}/${each.skill}`)) }] : []),
      ...(fields.mcpServers ? [{ label: 'MCP', value: listed(fields.mcpServers) }] : []),
      ...(helpers.length ? [{ label: t('ProposalCard.callable'), value: listed(helpers) }] : []),
      ...(fields.inheritCodingRules === false ? [{ label: t('ProposalCard.rules'), value: t('ProposalCard.rulesOff') }] : [])
    ]
  }
}

// What an agent proposes the user make (antumi_propose), in the dock: all of what the click makes,
// the text to its end once opened. editable: whether this window has the forms to change it in first.
export function ProposalCard({ conversationId, item, proposal, editable = false }: { conversationId: string; item: QuestionItem; proposal: Proposed; editable?: boolean }) {
  const host = useHostKey()
  const { busy, respond } = useResponder(conversationId, item.requestId)
  const routineFacts = useRoutineFacts()
  const agentFacts = useAgentFacts()
  const [editing, setEditing] = useState(false)
  const facts = proposal.kind === 'routine' ? routineFacts(proposal.fields) : agentFacts(proposal.fields)
  const text = proposal.kind === 'routine' ? proposal.fields.target.text : proposal.fields.instructions
  const ref = { conversationId, requestId: item.requestId }
  const edit = () => proposal.kind === 'agent' ? editAgentProfile(host, proposal.fields, ref) : setEditing(true)
  const [question] = item.questions
  return (
    <div className="chat-request chat-proposal" data-waiting>
      <div className="chat-proposal-head">
        {proposal.kind === 'agent' ? <PersonIcon /> : <ClockIcon />}
        <span className="chat-request-title">{proposalName(proposal)}</span>
        <span className="chat-ask-chip">{t(proposal.kind === 'agent' ? 'ProposalCard.agent' : 'ProposalCard.routine')}</span>
      </div>
      <dl className="chat-proposal-facts">
        {facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <details className="chat-proposal-text" open={text.length <= SHORT_CHARS || undefined}>
        <summary><ChevronRightIcon />{t(proposal.kind === 'agent' ? 'ProposalCard.instructions' : 'ProposalCard.prompt')}<span className="muted">{t('ProposalCard.characters', { count: text.length })}</span></summary>
        <pre>{text || t('ProposalCard.empty')}</pre>
      </details>
      <p className="chat-proposal-reason muted">{proposal.reason}</p>
      <div className="chat-request-actions">
        <button type="button" className="button ghost" disabled={busy} onClick={() => void respond('deny')}>{t('ProposalCard.decline')}</button>
        <span className="chat-dock-spacer" />
        {editable && <button type="button" className="button" disabled={busy} onClick={edit}>{t('ProposalCard.edit')}</button>}
        <button type="button" className="button primary" disabled={busy || !question} onClick={() => { if (question) void respond('allow', { answers: { [question.id]: [PROPOSAL_CREATE] }, shownInFull: true }) }}>{t('ProposalCard.create')}</button>
      </div>
      {editing && proposal.kind === 'routine' && <RoutineEditor routine={null} seed={proposal.fields} proposal={ref} onClose={() => setEditing(false)} />}
    </div>
  )
}

const CLOSED = { dismissed: 'ProposalCard.declined', superseded: 'ProposalCard.replaced', closed: 'ProposalCard.closed' } as const

// Where it sits in the conversation: pointing down to its card while it waits, then how it came out.
export function ProposalLine({ item, proposal }: { item: QuestionItem; proposal: Proposed }) {
  const host = useHostKey()
  const { outcome } = proposal
  const name = proposalName(proposal)
  const made = outcome?.kind === 'created' ? outcome : null
  const there = useCore((s) => made !== null && (proposal.kind === 'agent' ? s.agentProfiles[made.id] !== undefined : s.routines.some((routine) => routine.id === made.id)))
  if (item.resolution === null) return <div className="chat-request-line" data-waiting>{t('ProposalCard.waiting', { name })}</div>
  if (made) return (
    <div className="chat-request-line">
      {t('ProposalCard.created', { name: made.name })}
      {there && <> · <button type="button" className="link-button" onClick={() => proposal.kind === 'agent' ? openAgentProfile(host, made.id) : setRoutinesOpen(true, 'routines', host)}>{t('ProposalCard.open')}</button></>}
    </div>
  )
  return <div className="chat-request-line">{
    outcome?.kind === 'failed' ? t('ProposalCard.failed', { name, reason: reasonText(outcome.code, outcome.reason) })
      : outcome?.kind === 'said' ? t('ProposalCard.said', { name, text: outcome.text })
        : t(CLOSED[item.closed ?? 'closed'], { name })
  }</div>
}
