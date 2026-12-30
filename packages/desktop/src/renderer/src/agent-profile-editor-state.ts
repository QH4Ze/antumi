import type { AgentProfile, AgentProfileFields } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { ALL_GROUPS, type GroupFilter } from './agent-groups'
import { profileProposalDraftKey, saveProfileDraft } from './agent-profile-drafts'
import type { AgentProfileMarkdownWarning } from './agent-profile-markdown'
import type { AgentProfileTemplate } from './agent-profile-templates'
import type { ProfileEditorSection } from './components/AgentProfileEditor'
import { rememberConfigurationHost } from './front-host'
import { coreOf } from './hosts'
import { createPerHostStore } from './per-host-store'
import type { ProposalRef } from './proposals'
import { selectSquad, useWindow } from './window-store'

export type ImportedOrigin = { sourceName: string | null; warnings: readonly AgentProfileMarkdownWarning[] }

export const useProfileEditor = createPerHostStore<{
  editorKey: string
  view: 'list' | 'editor'
  templatesOpen: boolean
  importOpen: boolean
  profile: AgentProfile | null
  seed: AgentProfileFields | null
  template: AgentProfileTemplate | null
  copyFrom: string | null
  imported: ImportedOrigin | null
  drafted: string | null
  describing: string
  proposal: (ProposalRef & { editorKey: string }) | null
  section?: ProfileEditorSection
  groupFilter: GroupFilter
  newGroupId: string | null
}>(() => ({
  editorKey: crypto.randomUUID(),
  view: 'list',
  templatesOpen: false,
  importOpen: false,
  profile: null,
  seed: null,
  template: null,
  copyFrom: null,
  imported: null,
  drafted: null,
  describing: '',
  proposal: null,
  groupFilter: ALL_GROUPS,
  newGroupId: null
}))

export function openAgentProfile(host: HostKey, id: string, section?: ProfileEditorSection): void {
  const profile = coreOf(host).getState().agentProfiles[id]
  if (!profile) return
  selectSquad(null)
  useWindow.setState({ agentProfilesTab: 'profiles' })
  rememberConfigurationHost(host)
  useProfileEditor.of(host).setState({ editorKey: crypto.randomUUID(), view: 'editor', templatesOpen: false, importOpen: false, profile, seed: null, template: null, copyFrom: null, imported: null, drafted: null, section })
}

export function editAgentProfile(host: HostKey, seed: AgentProfileFields, proposal: ProposalRef | null = null): void {
  const editorKey = crypto.randomUUID()
  if (proposal) saveProfileDraft(host, profileProposalDraftKey(proposal.requestId), null)
  selectSquad(null)
  useWindow.setState({ agentProfilesTab: 'profiles' })
  rememberConfigurationHost(host)
  useProfileEditor.of(host).setState({ editorKey, proposal: proposal && { ...proposal, editorKey }, view: 'editor', templatesOpen: false, importOpen: false, profile: null, seed, template: null, copyFrom: null, imported: null, drafted: null, section: undefined, newGroupId: null })
}

// As the page's own 新建智能体, from elsewhere: the agents page, with its templates to start from.
export function createAgentProfile(host: HostKey): void {
  selectSquad(null)
  useWindow.setState({ agentProfilesTab: 'profiles' })
  rememberConfigurationHost(host)
  useProfileEditor.of(host).setState({ templatesOpen: true, importOpen: false })
}

// What the page was last set to open on: an agent's page, or the start of a new one.
export function openedAgentProfile(host: HostKey): { id: string; section: ProfileEditorSection | null } | 'new' | null {
  const { view, profile, section, templatesOpen } = useProfileEditor.of(host).getState()
  return templatesOpen ? 'new' : view === 'editor' && profile ? { id: profile.id, section: section ?? null } : null
}
