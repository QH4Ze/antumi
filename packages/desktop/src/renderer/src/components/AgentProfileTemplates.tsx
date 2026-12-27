import { useEffect, useId, useRef, useState } from 'react'
import { agentSupportsReadOnly, type AgentProfile } from '@antumi/protocol'
import { agentDefaultModelChoice, useAgentCatalogState } from '../agent-models'
import { useAgentProfileDraft } from '../agent-profile-drafts'
import { coreOf } from '../hosts'
import { AgentRoutePicker } from './AgentRoutePicker'
import { AvatarPicker } from './AvatarPicker'
import { randomAvatar, rememberAvatarStyle } from '../avatar-style'
import { agentLabel } from '../labels'
import { AGENT_PROFILE_TEMPLATES, AGENT_PROFILE_TEMPLATE_SCENES, agentProfileTemplateSeed, startingAgent, templatesIn, type AgentProfileTemplate, type AgentProfileTemplateTab } from '../agent-profile-templates'
import { draftAskers, requestAgentProfileDraft, type DraftFailure } from '../agent-profile-drafting'
import { useOccludesBrowser } from '../browser-occlusion'
import { openConversationDraft, useCore, useHostKey, useAgentAvatarSupported, usePerform, useReadsByInstruction } from '../core-store'
import { useInstalledAgents } from '../installed-agents'
import { useHostPreferences } from '../host-preferences'
import { t } from '../i18n'
import { useHostPlace } from '../host-place'
import { BookIcon, BugIcon, ClockIcon, CloseIcon, DocumentIcon, FileChangesIcon, GlobeIcon, MergeIcon, PenLineIcon, PulseIcon, SearchIcon, SparkIcon, WarningIcon } from './icons'
import { Segmented } from './SettingsControls'
import { NamedTitle } from './HostPicker'
import { Spinner } from './Spinner'

const ICONS = { explorer: <SearchIcon />, reviewer: <FileChangesIcon />, debugger: <BugIcon />, tester: <PulseIcon />, planner: <BookIcon />, researcher: <GlobeIcon />, polisher: <PenLineIcon />, weekly: <ClockIcon />, prSummary: <MergeIcon /> }
const SCENE_LABEL = { all: 'AgentTemplates.sceneAll', develop: 'AgentTemplates.sceneDevelop', writing: 'AgentTemplates.sceneWriting', daily: 'AgentTemplates.sceneDaily' } as const

type Drafting = { state: 'idle' } | { state: 'asking' } | { state: 'failed'; failure: DraftFailure }

// description: what the user wrote in the box, kept by the page so going back to change the
// starting point finds it again.
export function AgentProfileTemplatesDialog({ description, onDescriptionChange, groupId, onCreated, onImportMarkdown, onClose }: {
  description: string
  onDescriptionChange: (text: string) => void
  groupId: string | null
  onCreated: (profile: AgentProfile) => void
  onImportMarkdown?: () => void
  onClose: () => void
}) {
  const at = useHostPlace()
  const host = useHostKey()
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const describeId = useId()
  const templatesId = useId()
  const rpc = useCore((state) => state.rpc)
  const draftSupported = useCore((state) => state.rpc?.features.includes('agent-profile-draft') ?? false)
  const installed = useInstalledAgents()
  const quickModels = useHostPreferences((state) => state.quickModels)
  const [drafting, setDrafting] = useState<Drafting>({ state: 'idle' })
  const [tab, setTab] = useState<AgentProfileTemplateTab>('all')
  const perform = usePerform()
  const draft = useAgentProfileDraft(null, null, undefined, startingAgent(installed), null, 'create-dialog')
  const { fields, setFields } = draft
  const [faceKey] = useState(() => crypto.randomUUID())
  const [face] = useState(() => randomAvatar())
  const faces = useAgentAvatarSupported()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<AgentProfileTemplate | null>(null)
  const [generating, setGenerating] = useState(false)
  const [templates, setTemplates] = useState(false)
  const provider = useCore((state) => state.modelProviders.find((item) => item.id === fields.modelProvider) ?? null)
  const defaults = useCore((state) => state.chatSettings?.agentDefaultModels)
  const models = useAgentCatalogState(fields.agent, true, provider, fields.modelProvider)
  const readsByInstruction = useReadsByInstruction()
  const unsupported = !readsByInstruction && fields.capability !== 'develop' && !agentSupportsReadOnly(fields.agent)
  const customName = fields.name.trim() && fields.name !== selected?.name ? fields.name : ''
  const pick = (template: AgentProfileTemplate) => {
    const seed = agentProfileTemplateSeed(template, installed)
    setFields({ ...fields, name: customName || seed.name, description: seed.description, instructions: seed.instructions,
      capability: seed.capability, skills: seed.skills, mcpServers: seed.mcpServers })
    setSelected(template)
    setTemplates(false)
    setError(null)
  }
  const blank = () => {
    setFields({ ...fields, name: '', instructions: '', description: '', capability: 'readOnly', skills: null, mcpServers: null })
    setSelected(null)
    setTemplates(false)
    setGenerating(false)
    setDrafting({ state: 'idle' })
    setError(null)
  }
  // A draft arriving after the dialog closed is dropped: the user has moved on.
  const open = useRef(true)
  useEffect(() => {
    const element = dialog.current
    open.current = true
    element?.showModal()
    return () => { open.current = false; element?.close() }
  }, [])
  const choose = (action: () => void) => { open.current = false; dialog.current?.close(); action() }
  const dismiss = () => { if (!saving) choose(onClose) }
  const asking = drafting.state === 'asking'
  const busy = saving || asking
  const canSave = !!rpc && !!fields.name.trim() && !busy && !unsupported
  const save = async () => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    const { name, description, instructions, agent, modelProvider, model, effort, capability, skills, mcpServers } = fields
    const saved = await perform((client) => client.call('agentProfiles.save', {
      name, description, instructions, agent, modelProvider, model, effort, capability, skills, mcpServers,
      ...(groupId ? { groupId } : {}), ...(faces ? { avatar: fields.avatar ?? face } : {})
    }), setError)
    if (!saved) { setSaving(false); return }
    coreOf(host).setState((state) => ({ agentProfiles: { ...state.agentProfiles, [saved.id]: saved } }))
    if (faces) rememberAvatarStyle(saved.avatar)
    draft.commit(saved)
    if (open.current) choose(() => onCreated(saved))
  }
  const text = description.trim()
  const generate = async () => {
    if (!rpc || !text || asking) return
    setDrafting({ state: 'asking' })
    const askers = draftAskers({ agent: fields.agent, modelProvider: fields.modelProvider ?? null, providerSmallModel: provider?.smallModel }, installed, quickModels)
    if (fields.model && askers[0]) askers[0].model = fields.model
    const outcome = await requestAgentProfileDraft(rpc, text, askers)
    if (!open.current) return
    if ('draft' in outcome) {
      const { name, description, instructions, capability } = outcome.draft
      setFields({ ...fields, name: customName || name, description, instructions, capability, skills: null, mcpServers: null })
      setSelected(null)
      setGenerating(false)
      setDrafting({ state: 'idle' })
      setError(null)
    }
    else setDrafting({ state: 'failed', failure: outcome.failure })
  }
  const shown = templatesIn(tab)
  const tabs = (['all', ...AGENT_PROFILE_TEMPLATE_SCENES] as const).map((value) => ({ value, label: t(SCENE_LABEL[value], { count: templatesIn(value).length }) }))
  return <dialog ref={dialog} className="modal agent-template-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); dismiss() }}
    onClick={(event) => { if (event.target === event.currentTarget) dismiss() }}>
    <div className="modal-body">
      <header className="modal-header"><NamedTitle id={titleId}>{t('AgentProfiles.create')}</NamedTitle><button type="button" className="icon-button modal-close" disabled={saving} aria-label={t('BackdropPicker.close')} onClick={dismiss}><CloseIcon /></button></header>
      <div className="agent-create-controls" inert={busy}>
        <div className="agent-create-identity">
          {faces && <AvatarPicker id={faceKey} avatar={fields.avatar ?? face} disabled={busy} onChange={(avatar) => setFields({ ...fields, avatar })} />}
          <label>{t('AgentProfiles.name')}<input autoFocus className="input" required maxLength={60} value={fields.name}
            onChange={(event) => { setError(null); setFields({ ...fields, name: event.target.value }) }} /></label>
        </div>
        <div className="agent-create-model">
          <span>{t('ProfileEditor.createRoute')} · {agentLabel(fields.agent)}</span>
          <AgentRoutePicker agent={fields.agent} agents={installed} remember={false} size="field"
            catalog={models.catalog} refreshing={models.refreshing} refreshFailed={models.refreshFailed} onRefresh={models.refresh}
            defaultSelection={agentDefaultModelChoice(fields.agent, fields.modelProvider, defaults, models.catalog)}
            choice={{ model: fields.model ?? undefined, effort: fields.effort ?? undefined }} modelProvider={fields.modelProvider ?? null}
            onAgent={(agent) => setFields({ ...fields, agent, modelProvider: null, model: null, effort: null })}
            onProvider={(modelProvider) => setFields({ ...fields, modelProvider, model: null, effort: null })}
            onChange={(choice) => setFields({ ...fields, model: choice.model ?? null, effort: choice.effort ?? null })} />
        </div>
      </div>
      <div className="agent-template-start" inert={busy}>
        <strong>{t('ProfileEditor.instructions')}</strong>
        <button type="button" className="button ghost" aria-expanded={templates} onClick={() => { setTemplates(!templates); setGenerating(false) }}>
          <BookIcon />{selected?.name ?? t('AgentTemplates.fromTemplateHeading')}
        </button>
        {draftSupported && <button type="button" className="button ghost" aria-expanded={generating} onClick={() => { setGenerating(!generating); setTemplates(false) }}>
          <SparkIcon />{t('AgentDraft.generate')}
        </button>}
        {selected && <button type="button" className="button ghost" onClick={blank}>{t('AgentTemplates.blank')}</button>}
      </div>
      {generating && draftSupported && <section className="agent-draft-box" aria-busy={asking}>
        <label htmlFor={describeId}>{t('AgentDraft.label')}</label>
        <textarea id={describeId} className="input" rows={2} maxLength={2000} autoFocus readOnly={asking} placeholder={t('AgentDraft.placeholder')} value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
          onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void generate() } }} />
        {drafting.state === 'failed' && <div className="agent-draft-error" role="alert">
          <WarningIcon />
          <span title={drafting.failure.unsupported ? undefined : drafting.failure.detail}>{drafting.failure.unsupported ? t('AgentDraft.unsupported', at) : t('AgentDraft.failed', { detail: drafting.failure.detail })}</span>
          {!drafting.failure.unsupported && <button type="button" className="button" onClick={() => void generate()}>{t('AgentDraft.retry')}</button>}
          <button type="button" className="button ghost" onClick={blank}>{t('AgentDraft.blankInstead')}</button>
        </div>}
        <div className="agent-draft-foot">
          <p role="status">{t(asking ? 'AgentDraft.generatingNote' : 'AgentDraft.note')}</p>
          <button type="button" className="button primary" disabled={!text || asking || !rpc} onClick={() => void generate()}>{asking ? <><Spinner />{t('AgentDraft.generating')}</> : <><SparkIcon />{t('AgentDraft.generate')}</>}</button>
        </div>
      </section>}
      {!draftSupported && <p inert={busy} className="agent-template-dialog-description muted">{t('AgentTemplates.chooseHint')}<button type="button" className="link-button" onClick={() => choose(() => { onClose(); openConversationDraft(host) })}>{t('AgentsPageHeader.openNewConversation')}</button></p>}
      {templates && <section className="agent-profile-templates" aria-labelledby={templatesId} inert={asking} data-busy={asking || undefined}>
        <div className="agent-template-head">
          <h3 id={templatesId}>{t(draftSupported ? 'AgentTemplates.orTemplate' : 'AgentTemplates.fromTemplateHeading')} <span className="agent-template-count">{t('AgentTemplates.count', { count: AGENT_PROFILE_TEMPLATES.length })}</span></h3>
          <Segmented labelId={templatesId} value={tab} options={tabs} onChange={setTab} />
        </div>
        <ul className="agent-template-grid">
          {shown.map((template) => <li key={template.id}>
            <button type="button" className="agent-template-card" title={template.description} aria-pressed={selected?.id === template.id} onClick={() => pick(template)}>
              <span className="agent-template-card-top"><span className="agent-template-icon" aria-hidden="true">{ICONS[template.id]}</span><span className="agent-template-name">{template.name}</span><span className="agent-template-tag">{t(template.capability === 'readOnly' ? 'ProfileEditor.readOnly' : 'ProfileEditor.develops')}</span></span>
              <span className="agent-template-summary">{template.summary}</span>
            </button>
          </li>)}
        </ul>
      </section>}
      <textarea className="input agent-create-instructions" rows={5} maxLength={20000} aria-label={t('ProfileEditor.instructions')}
        placeholder={t('AgentTemplates.startHint')} disabled={busy} value={fields.instructions ?? ''}
        onChange={(event) => setFields({ ...fields, instructions: event.target.value })} />
      <div className="agent-create-access" inert={busy}>
        <strong id={describeId + '-access'}>{t('ProfileEditor.capability')}</strong>
        <Segmented labelId={describeId + '-access'} value={fields.capability ?? 'readOnly'}
          options={[{ value: 'readOnly', label: t('ProfileEditor.readOnly') }, { value: 'develop', label: t('ProfileEditor.develops') }]}
          onChange={(capability) => setFields({ ...fields, capability })} />
      </div>
      {(unsupported || error) && <p role="alert" className="modal-error">{unsupported ? t('AgentTemplates.readOnlyUnsupported') : error}</p>}
      <footer className="agent-create-footer">
        {onImportMarkdown && <button type="button" disabled={busy} className="button ghost" onClick={() => choose(onImportMarkdown)}><DocumentIcon />{t('AgentMarkdown.importButton')}</button>}
        <button type="button" className="button ghost" disabled={saving} onClick={dismiss}>{t('ChatCommandSettings.cancel')}</button>
        <button type="button" className="button primary" disabled={!canSave} onClick={() => void save()}>{t(saving ? 'ProfileEditor.saving' : 'AgentProfiles.create')}</button>
      </footer>
    </div>
  </dialog>
}
