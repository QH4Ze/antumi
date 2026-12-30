import { UsageSettings } from './UsageSettings'
import { getLanguage, localized, t, tr, useLocale } from '../i18n'
import type { BrowserSite, BrowserStatus, WireUsage } from '@antumi/protocol'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { providerOptions } from './ProviderPicker'
import { ModelRoutePicker } from './ModelRoutePicker'
import { servingProviders } from '../model-provider-choice'
import { useProviderCatalog } from '../agent-models'
import { AGENT_KINDS, ANTUMI_TOOL_COUNTS, ANTUMI_TOOL_GROUPS, agentDescriptor, browserHostOf, antumiToolsOn, isManagementToolGroup, MANAGEMENT_TOOL_GROUPS, DEFAULT_AGENT_CONCURRENCY, HISTORY_TOOLS, LANGUAGE_NAMES, PROTOCOL_VERSION, quickModel, TODO_TOOLS, TRANSLATE_LANGUAGES, UNATTENDED_MODES, type AgentKind, type AntumiToolGroup, type SourceDescriptor, type UnattendedMode } from '@antumi/protocol'
import packageJson from '../../../../package.json'
import { keepsAwake, setAwakeMode, setChatSettings, useAwakeSupported, useCore, useBrowserSupported, useChatCommandsSupported, useCodingRulesSupported, useConfigTransferSupported, useConversationArchiveSupported, useKnowledgeBaseSupported, useMcpServersSupported, useModelProvidersSupported, useSessionImportSupported, useWorkbenchImportSupported, useAccountsSupported, useAgentProxySupported, useProjectConfigEditSupported, useProjectWorktreeRootsSupported, useSkillsSupported, useTranslateSupported, useWireLogSupported, useHostKey, usePerform } from '../core-store'
import { setSettingsOpen, useWindow } from '../window-store'
import { openHostSettings } from '../front-host'
import { hostName } from '../host-links'
import { MAX_PROJECT_NAME, setHostPreference, useHostPreferences } from '../host-preferences'
import { setPreference, usePreferences, type Preferences } from '../preferences'
import { renameProject } from '../project-names'
import { ProjectColorPicker } from './ProjectColorPicker'
import { ProjectIcon } from './ProjectIcon'
import { TitleEditor } from './TitleEditor'
import { UNATTENDED_LABEL } from '../schedules'
import { askConfirm } from '../confirm-dialog'
import { modeLabel } from './ChatOptionsBar'
import { detectedAgents, useInstalledAgents } from '../installed-agents'
import { PluginSettings } from './PluginSettings'
import { InstalledAgentsSettings } from './InstalledAgentsSettings'
import { PromptEnhanceSettings } from './PromptEnhanceSettings'
import { TitleNamingSettings } from './TitleNamingSettings'
import { AutoArchiveSettings } from './AutoArchiveSettings'
import { WorktreeCleanSettings } from './WorktreeCleanSettings'
import { WorktreeRootSettings } from './WorktreeRootSettings'
import { ProjectWorktreeRootDialog } from './ProjectWorktreeRootDialog'
import { PullRequestSettings } from './PullRequestSettings'
import { agentLabel, agoText } from '../labels'
import { appVersion, canManageLoginItem, canNotify, canShowIsland, canShowPet, canShowRequestPopup, getLoginItem, setLoginItem } from '../desktop-bridge'
import { updateCloseBehavior, useCloseBehavior, useCloseBehaviorSupported } from '../close-behavior'
import type { CloseBehavior } from '../../../shared/close-behavior'
import { nativeLanguageName, OFFERED_LANGUAGES } from '../../../shared/ui-languages'
import { languageOptions } from '../language'
import { formatBytes } from '../wire-entries'
import {
  AgentIcon,
  ArrowLeftIcon,
  BellIcon,
  BookIcon,
  BugIcon,
  ChatIcon,
  ContrastIcon,
  FolderIcon,
  GaugeIcon,
  EmulatorIcon, GlobeIcon,
  InboxIcon,
  MegaphoneIcon,
  ArrowUpIcon,
  PlugIcon,
  CloudIcon,
  PersonIcon,
  PuzzleIcon,
  SearchIcon,
  SparkIcon,
  BoltIcon,
  RobotIcon,
  PulseIcon,
  RulesIcon,
  PhoneIcon, LaptopIcon, TuningIcon, MicIcon, PenLineIcon, NutIcon, CloseCircleIcon, DownloadIcon, WorktreeIcon, TranslateIcon } from './icons'
import { ChatCommandSettings } from './ChatCommandSettings'
import { CodingRulesSettings } from './CodingRulesSettings'
import { VoiceSettings } from './VoiceSettings'
import { DefaultPermissionModeSettings } from './DefaultPermissionModeSettings'
import { KnowledgeBaseSettings } from './KnowledgeBaseSettings'
import { SkillsSettingsSection } from './SkillsSettingsSection'
import { WORKBUDDY_PLUGINS_TAB } from './WorkbuddyPlugins'
import { McpSettingsSection } from './McpSettingsSection'
import { ConfigTransferSettings } from './ConfigTransferSettings'
import { SessionImportSettings } from './SessionImportSettings'
import { WorkbenchImportSettings } from './WorkbenchImportSettings'
import { ArchivedConversationSettings } from './ArchivedConversationSettings'
import { ModelProviderSettings } from './ModelProviderSettings'
import { AgentAccountSettings } from './AgentAccountSettings'
import { AgentProxySettings } from './AgentProxySettings'
import { GitInstallHint } from './GitInstallHint'
import { checkStatusText } from '../environment-text'
import { settingsSectionOf, sourceSearchTerms, SOURCES_SECTION } from '../source-settings-route'
import { TEAM_TOOLS_LINK } from '../settings-links'
import { foundSections, matches, matchesOwnOnly, matchesTerms, matchesTitle, searchPanel, sectionPanels } from '../settings-search'
import { SourceSettingsList } from './SourceSettingsList'
import { projectName } from './ProjectPicker'
import { Segmented, SettingsGroup, SettingsRow, Stepper, Toggle } from './SettingsControls'
import { WebhookSettings } from './WebhookSettings'
import { MobileSettings, useMobileSupported } from './MobileSettings'
import { useDevicesSupported } from '../devices'
import { DeviceSettings } from './DeviceSettings'
import { BrowserNotificationsRow, useWebAccessSupported, WebAccessSettings } from './WebAccessSettings'
import { canUseVoiceBridge } from '../voice/voice-bridge'
import { canReadAloud } from '../read-aloud/read-aloud-bridge'
import { ReadAloudSettings } from './ReadAloudSettings'
import { StorageSettings, useAttachmentSweepSupported } from './StorageSettings'
import { BackendLocationSettings } from './BackendLocationSettings'
import { useBackendLocation, useBackendLocationShown } from '../backend-location-state'
import { placesDescription } from '../backend-location-labels'
import { useAnotherChosen, useChoosesHost } from '../host-choice'
import { useHostPlace, type HostPlace } from '../host-place'
import { ThisComputerMark } from './HostMark'
import { ConfigurationHostMark, ConfigurationHostPicker } from './HostPicker'
import { ChosenComputersRows, HostAway, useEditorOpen, useHostAway } from './HostAway'
import { OnThisComputer, ThisComputersRows } from './ThisComputersRows'
import { SupportHeader, SupportSettings } from './SupportSettings'
import { ProjectConfigDialog, projectConfigSummary } from './ProjectConfigDialog'
import { useOccludesBrowser } from '../browser-occlusion'
import { UpdateSettings } from './UpdateNotice'
import { SettingsUpdateCount } from './SettingsUpdateCount'
import { PetSettings } from './PetSettings'
import { AppearanceSettings } from './AppearanceSettings'
import { KeyboardShortcutSettings, matchingShortcuts } from './KeyboardShortcutSettings'
import './settings-page.css'
import { coreOf } from '../hosts'
import { PROJECT_EMAIL } from '../project-contact'
import type { HostKey } from '../../../shared/backend-location'

function NativeNotificationRows() {
  const notifications = usePreferences((s) => s.notifications)
  const island = usePreferences((s) => s.island)
  // Kept up always only where there is an island to keep: macOS.
  const islandOptions: { value: Preferences['island']; label: string }[] = [
    { value: 'off', label: t('SettingsPage.islandOff') },
    { value: 'requests', label: t('SettingsPage.islandWhenNeeded') },
    ...(canShowIsland() ? [{ value: 'always' as const, label: t('SettingsPage.always') }] : [])
  ]
  return (
    <>
      {canNotify() && (
        <SettingsRow
          label={t('SettingsPage.systemNotifications')}
          description={t('SettingsPage.whenTheWindowIsInTheBackgroundNotify')}
          control={(labelId) => <Toggle labelId={labelId} checked={notifications} onChange={(next) => setPreference('notifications', next)} />}
        />
      )}
      <BrowserNotificationsRow />
      {canShowRequestPopup() && (
        <SettingsRow
          label={t('SettingsPage.islandLabel')}
          description={t('SettingsPage.islandDescription')}
          control={(labelId) => <Segmented labelId={labelId} value={island} options={islandOptions} onChange={(next) => setPreference('island', next)} />}
        />
      )}
    </>
  )
}

function WindowTraySettings() {
  const behavior = useCloseBehavior()
  const options: readonly { value: CloseBehavior; label: string }[] = [
    { value: 'tray', label: t('WindowTray.optionTray') },
    { value: 'quit', label: t('WindowTray.optionQuit') },
    { value: 'ask', label: t('WindowTray.optionAsk') }
  ]
  return (
    <SettingsRow
      label={t('WindowTray.closeActionLabel')}
      description={t('WindowTray.closeActionDescription')}
      control={(labelId) => (
        <Segmented labelId={labelId} value={behavior} options={options} onChange={(next) => void updateCloseBehavior(next)} />
      )}
    />
  )
}

function StartupSettings() {
  const [state, setState] = useState<{ supported: boolean; enabled: boolean } | null>(null)
  // Read again on focus: the user may have just changed it in System Settings or Task Manager.
  useEffect(() => {
    let live = true
    const read = () => void getLoginItem().then((found) => { if (live) setState(found) })
    read()
    window.addEventListener('focus', read)
    return () => { live = false; window.removeEventListener('focus', read) }
  }, [])
  const toggle = async (enabled: boolean) => {
    setState((current) => current && { ...current, enabled })
    setState(await setLoginItem(enabled))
  }
  return (
    <SettingsRow
      label={t('Startup.openAtLoginLabel')}
      control={(labelId) => (
        <Toggle labelId={labelId} checked={state?.enabled ?? false} disabled={!state?.supported} onChange={(next) => void toggle(next)} />
      )}
    />
  )
}

function GeneralSettings() {
  const language = usePreferences((s) => s.language)
  const pauseBackgroundAnimations = usePreferences((s) => s.pauseBackgroundAnimations)
  const closeBehavior = useCloseBehaviorSupported()
  return (
    <ThisComputersRows><SettingsGroup>
      <SettingsRow label={t('language.interfaceLanguage')} description={t('language.description')}
        control={(labelId) => <Segmented labelId={labelId} value={language} onChange={(value) => setPreference('language', value)}
          options={languageOptions(OFFERED_LANGUAGES)} />} />
      {canManageLoginItem() && <StartupSettings />}
      {closeBehavior && <WindowTraySettings />}
      <SettingsRow label={t('SettingsPage.playBackgroundAnimations')} description={t('SettingsPage.playBackgroundAnimationsDescription')}
        control={(labelId) => <Toggle labelId={labelId} checked={!pauseBackgroundAnimations} onChange={(next) => setPreference('pauseBackgroundAnimations', !next)} />} />
    </SettingsGroup></ThisComputersRows>
  )
}

function GeneralAndStorageSettings() {
  const away = useHostAway() !== null
  const storage = useAttachmentSweepSupported() || away
  return <><GeneralSettings />{storage && <ChosenComputersRows><StorageSettings /></ChosenComputersRows>}</>
}

// The model one agent does small jobs with: its cheapest by default, which the first option names, or
// one the user picked from its catalog.
export function QuickModelPicker({ agent }: { agent: AgentKind }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  const [providerId, setProviderId] = useState<string | null>(null)
  const providers = servingProviders(useCore((state) => state.modelProviders), agent)
  const provider = useCore((state) => state.modelProviders.find((item) => item.id === providerId))
  const catalog = useProviderCatalog(agent, providerId)
  const ownModel = useHostPreferences((s) => s.quickModels[agent])
  const picked = provider?.smallModel ?? ownModel ?? ''
  const descriptor = agentDescriptor(agent)
  const cheapest = quickModel(descriptor.quickModels, catalog)
  const needsPick = Boolean(!providerId && descriptor.quickNeedsModel && catalog !== undefined && !cheapest)
  const cheapestLabel = catalog?.models.find((model) => model.id === cheapest)?.label ?? (catalog === undefined ? '…' : t('ChatPicker.defaultModel'))
  const automatic = needsPick ? t('SettingsPage.pickQuickModel') : t('SettingsPage.automatic', { cheapestLabel: cheapestLabel })
  // Small jobs take no effort or speed, so models list bare and the menu has no rows below them.
  const listed = (catalog?.models ?? []).map((model) => ({ value: model.id, label: model.label, description: model.description || undefined, efforts: [] }))
  const models = [
    ...listed,
    // A pick the catalog no longer lists stays shown, saying what translates in its place, so it can
    // be changed; core falls back on the cheapest the same way.
    ...(picked && !catalog?.models.some((model) => model.id === picked)
      ? [{
        value: picked,
        label: catalog
          ? (needsPick ? t('SettingsPage.unavailablePickQuickModel', { picked }) : t('SettingsPage.unavailableUsingAutomatic', { picked: picked, cheapestLabel: cheapestLabel }))
          : picked,
        efforts: []
      }]
      : [])
  ]
  const hasProviders = descriptor.capabilities.modelProviders.length > 0
  const pick = (value: string) => {
    if (provider) {
      void perform((rpc) => rpc.call('modelProviders.save', { ...provider, apiKey: null, smallModel: value }))
      return
    }
    const { [agent]: _gone, ...rest } = useHostPreferences.of(host).getState().quickModels
    setHostPreference(host, 'quickModels', value ? { ...rest, [agent]: value } : rest)
    if (coreOf(host).getState().chatSettings?.titleModels !== undefined) {
      void setChatSettings(host, { titleModels: useHostPreferences.of(host).getState().quickModels })
    }
  }
  const defaultChoice = provider
    ? null
    : needsPick
      ? (picked ? { label: t('AgentPermissions.modeUnset') } : null)
      : { label: automatic, description: t('SettingsPage.cheapestSmallModel') }
  // The provider only picks whose small model shows here, so it is not remembered as a chat's is;
  // Automatic is the agent's own, as a provider always names its small model.
  return (
    <span className="quick-model">
      <AgentIcon agent={agent} />
      <span className="quick-model-agent">{agentLabel(agent)}</span>
      <ModelRoutePicker
        providers={hasProviders ? providerOptions(agent, providers, providerId, at) : []}
        provider={providerId ?? ''}
        onProvider={(next) => setProviderId(next || null)}
        onManage={hasProviders ? () => setSettingsOpen(true, 'model-providers') : undefined}
        placeholder={provider ? t('SettingsPage.automatic_1569') : automatic}
        models={providerId && !provider ? [] : models}
        model={picked || null}
        effort={null}
        defaultChoice={defaultChoice}
        onDefault={defaultChoice ? () => pick('') : undefined}
        onModel={pick}
        onEffort={() => {}}
        tone={providerId && !provider ? 'warning' : undefined}
        title={providerId && !provider ? t('ProviderPicker.unavailableHint') : undefined}
        align="end"
        placement="below"
      />
    </span>
  )
}

function TranslationRows() {
  const to = usePreferences((s) => s.translateTo)
  const auto = usePreferences((s) => s.autoTranslate)
  const supported = useTranslateSupported()
  return (
    <>
      <ChosenComputersRows quiet>{!supported && <p className="muted">{t('SettingsPage.theConnectedCoreIsTooOldToTranslate')}</p>}</ChosenComputersRows>
      <ThisComputersRows>
      <SettingsRow
        label={t('SettingsPage.translateTo')}
        description={t('SettingsPage.aTranslateButtonAppearsWhenAReplyIs')}
        control={(labelId) => (
          <Segmented labelId={labelId} value={to} options={TRANSLATE_LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))} onChange={(next) => setPreference('translateTo', next)} />
        )}
      />
      <SettingsRow
        label={t('SettingsPage.autoTranslate')}
        description={t('SettingsPage.translateOnlyRepliesVisibleOnScreenClickOriginal')}
        control={(labelId) => <Toggle labelId={labelId} checked={auto} onChange={(next) => setPreference('autoTranslate', next)} />}
      />
      </ThisComputersRows>
    </>
  )
}

// The hosted browser's state in a few words, and what to do about it.
function browserStatusText(status: BrowserStatus | null): string {
  if (!status) return t('SettingsPage.checking')
  switch (status.state) {
    case 'app-closed':
      return t('SettingsPage.notConnectedTheBrowserRunsInTheAntumi')
    case 'starting':
      return t('SettingsPage.starting')
    case 'ready':
      return status.running ? t('SettingsPage.readyAndRunning') : t('SettingsPage.ready')
    case 'error':
      return t('SettingsPage.error', { value1: status.message ?? t('BrowserPanel.unknownError') })
  }
}

function BrowserRows() {
  const status = useCore((s) => s.browser)
  const openOnTab = usePreferences((s) => s.openBrowserOnTab)
  return (
    <>
      <ChosenComputersRows><SettingsRow
        label={t('BrowserSidePanel.browser')}
        description={t('SettingsPage.agentOpensScreenshotsAndInteractsWithPagesIn')}
        control={() => <span className="muted">{browserStatusText(status)}</span>}
      /></ChosenComputersRows>
      <ThisComputersRows><SettingsRow
        label={t('SettingsPage.showBrowserAutomaticallyWhenAgentOpensAPage')}
        description={t('SettingsPage.whenOffClickOpenOnThePageCard')}
        control={(labelId) => (
          <Toggle labelId={labelId} checked={openOnTab} onChange={(next) => setPreference('openBrowserOnTab', next)} />
        )}
      /></ThisComputersRows>
      <ChosenComputersRows quiet><AlwaysAllowedSites /></ChosenComputersRows>
    </>
  )
}

// Whether what was typed names a site: a word alone parses as a host too.
const siteNamed = (text: string) => !/\s/.test(text.trim()) && Boolean(browserHostOf(text)?.includes('.'))

// The sites agents open in every conversation without asking, each to be taken back here.
function AlwaysAllowedSites() {
  const perform = usePerform()
  const rpc = useCore((s) => s.rpc)
  const supported = rpc?.features.includes('browser-sites') ?? false
  const addable = rpc?.features.includes('browser-sites-add') ?? false
  const [sites, setSites] = useState<BrowserSite[] | null>(null)
  const [draft, setDraft] = useState('')
  useEffect(() => {
    if (!supported) return
    void perform((rpc) => rpc.call('browser.sites', {})).then((list) => list && setSites(list))
  }, [rpc, supported, perform])
  if (!supported) return null
  const add = async () => {
    const list = await perform((rpc) => rpc.call('browser.allowSite', { host: browserHostOf(draft) ?? '' }))
    if (!list) return
    setSites(list)
    setDraft('')
  }
  const forget = async (host: string) => {
    if (await perform((rpc) => rpc.call('browser.forgetSite', { host }))) setSites((current) => current?.filter((site) => site.host !== host) ?? null)
  }
  return (
    <>
      <SettingsRow
        label={t('SettingsPage.alwaysAllowedSites')}
        description={t('SettingsPage.alwaysAllowedSitesDescription')}
        control={(labelId) => addable
          ? (
            <form className="browser-site-add" onSubmit={(event) => { event.preventDefault(); void add() }}>
              <input className="input" aria-labelledby={labelId} value={draft} placeholder="example.com" spellCheck={false} onChange={(event) => setDraft(event.target.value)} />
              <button type="submit" className="button small" disabled={!siteNamed(draft)}>{t('SettingsPage.addSite')}</button>
            </form>
          )
          : sites?.length === 0 ? <span className="muted">{t('SettingsPage.noAlwaysAllowedSites')}</span> : null}
      />
      {sites?.map((site) => (
        <SettingsRow
          key={site.host}
          label={site.host}
          description={t('SettingsPage.siteAllowedAgo', { ago: agoText(site.allowedAt) })}
          control={() => <button type="button" className="button small" onClick={() => void forget(site.host)}>{t('SettingsPage.removeSite')}</button>}
        />
      ))}
    </>
  )
}

function AgentSettings() {
  return (
    <SettingsGroup>
      <InstalledAgentsSettings />
    </SettingsGroup>
  )
}

// Older cores may only offer one of the two settings groups.
function useRunSettingsShown(): boolean {
  const awakeSupported = useAwakeSupported()
  const awake = useCore((s) => s.awake)
  const chatSettings = useCore((s) => s.chatSettings)
  return chatSettings?.maxConcurrentAgents !== undefined || Boolean(chatSettings?.agentConcurrency) || (awakeSupported && Boolean(awake))
}

function usePermissionSettingsShown(): boolean {
  const chatSettings = useCore((s) => s.chatSettings)
  return chatSettings?.defaultPermissionMode !== undefined || Boolean(chatSettings?.unattendedMode)
}

function RunSettings() {
  const host = useHostKey()
  const awakeSupported = useAwakeSupported()
  const awake = useCore((s) => s.awake)
  const chatSettings = useCore((s) => s.chatSettings)
  // Turned off still counts: its limit holds once it is back on.
  const found = detectedAgents(useCore((s) => s.environment))
  const [perAgentOpen, setPerAgentOpen] = useState(false)
  const concurrency = chatSettings?.agentConcurrency
  return (
    <>
      {chatSettings?.maxConcurrentAgents !== undefined && (
        <SettingsRow
          label={t('SettingsPage.maximumConcurrentAgents')}
          description={t('SettingsPage.atTheLimitNewConversationsMustWaitAnd')}
          control={(labelId) => (
            <Stepper labelId={labelId} value={chatSettings.maxConcurrentAgents ?? 20} min={1} max={50} unit={t('SettingsPage.items')} onChange={(maxConcurrentAgents) => void setChatSettings(host, { maxConcurrentAgents })} />
          )}
        />
      )}
      {/* One row per agent makes a long page; folded, the current limits still read at a glance. */}
      {concurrency && found.length > 0 && (
        <SettingsRow
          label={t('SettingsPage.perAgentLimits')}
          description={found.map((agent) => `${agentLabel(agent)} ${concurrency[agent] ?? DEFAULT_AGENT_CONCURRENCY}`).join(' · ')}
          control={() => (
            <button type="button" className="button ghost" aria-expanded={perAgentOpen} onClick={() => setPerAgentOpen(!perAgentOpen)}>
              {t(perAgentOpen ? 'ChatPlan.collapse' : 'SettingsPage.adjust')}
            </button>
          )}
        />
      )}
      {concurrency && perAgentOpen && found.map((agent) => (
        <SettingsRow
          key={agent}
          label={t('SettingsPage.concurrency', { value1: agentLabel(agent) })}
          control={(labelId) => (
            <Stepper labelId={labelId} value={concurrency[agent] ?? DEFAULT_AGENT_CONCURRENCY} min={1} max={50} unit={t('SettingsPage.items')} onChange={(count) => void setChatSettings(host, { agentConcurrency: { [agent]: count } })} />
          )}
        />
      ))}
      {awakeSupported && awake && (
        <SettingsRow
          label={t('SettingsPage.keepComputerAwake')}
          description={t('SettingsPage.agentsWaitingForYourInputDoNotPrevent')}
          control={(labelId) => !keepsAwake(host) ? <span className="muted">{t('SettingsPage.awakeUnavailable', { host: hostName(host) })}</span> : (
            <Segmented
              labelId={labelId}
              value={awake.mode}
              onChange={(mode) => void setAwakeMode(host, mode)}
              options={[
                { value: 'on', label: t('SettingsPage.always') },
                { value: 'auto', label: t('SettingsPage.whileAgentsWorkOrSchedulesArePending') },
                { value: 'off', label: t('common.off') }
              ]}
            />
          )}
        />
      )}
    </>
  )
}

// Allowing everything is said out loud once more before it takes effect.
async function chooseUnattendedMode(host: HostKey, unattendedMode: UnattendedMode): Promise<void> {
  if (unattendedMode === 'bypass' && !await askConfirm({ message: t('SettingsPage.confirmUnattendedBypass'), confirm: t('ChatPlan.allowEverything') })) return
  await setChatSettings(host, { unattendedMode })
}

// What an agent may do while nobody answers it, and what of the user's it may reach.
function PermissionSettings() {
  const host = useHostKey()
  const chatSettings = useCore((s) => s.chatSettings)
  // A core that allows every such run everything has nothing left to choose here.
  const allowed = useCore((s) => s.rpc?.features.includes('unattended-allowed') ?? false)
  // The mode careful means for each agent here, as it is when the model allows it.
  const careful = useInstalledAgents().filter((agent) => agentDescriptor(agent).capabilities.unattended)
    .map((agent) => t('SettingsPage.carefulModeOf', { value1: agentLabel(agent), value2: modeLabel(agent, agentDescriptor(agent).unattendedModes?.[0] ?? 'acceptEdits') }))
  return (
    <>
      <DefaultPermissionModeSettings />
      {chatSettings?.unattendedMode && allowed && (
        <SettingsRow
          label={t('SettingsPage.scheduledRunPermissions')}
          description={t('SettingsPage.unattendedRunsAllowEverything')}
          control={() => <span className="muted">{UNATTENDED_LABEL.bypass}</span>}
        />
      )}
      {chatSettings?.unattendedMode && !allowed && (
        <SettingsRow
          label={t('SettingsPage.scheduledRunPermissions')}
          description={t('SettingsPage.scheduledTasksAndConversationsStartUnattendedInThis', { value1: careful.length ? t('SettingsPage.carefulModes', { value1: new Intl.ListFormat(getLanguage(), { type: 'conjunction' }).format(careful) }) : '' })}
          control={(labelId) => (
            <Segmented
              labelId={labelId}
              value={chatSettings.unattendedMode ?? 'acceptEdits'}
              onChange={(unattendedMode) => void chooseUnattendedMode(host, unattendedMode)}
              options={UNATTENDED_MODES.map((value) => ({ value, label: UNATTENDED_LABEL[value] }))}
            />
          )}
        />
      )}
    </>
  )
}

// On a core that lets the user choose: to-dos and history by their own settings, the rest by group.
function useAntumiToolsShown(): boolean {
  const chatSettings = useCore((s) => s.chatSettings)
  return chatSettings?.userTodos !== undefined || chatSettings?.readHistory !== undefined || chatSettings?.antumiTools !== undefined
}

type ToolGroupText = () => { label: string; description: string }

const TOOL_GROUP_TEXT: Record<AntumiToolGroup, ToolGroupText> = {
  terminal: () => ({ label: t('AntumiToolSettings.terminal'), description: t('AntumiToolSettings.terminalDescription') }),
  pullRequests: () => ({ label: t('AntumiToolSettings.pullRequests'), description: t('AntumiToolSettings.pullRequestsDescription') }),
  browser: () => ({ label: t('AntumiToolSettings.browser'), description: t('AntumiToolSettings.browserDescription') }),
  squadCalls: () => ({ label: t('AntumiToolSettings.squadCalls'), description: t('AntumiToolSettings.squadCallsDescription') }),
  taskCalls: () => ({ label: t('AntumiToolSettings.taskCalls'), description: t('AntumiToolSettings.taskCallsDescription') }),
  wakes: () => ({ label: t('AntumiToolSettings.wakes'), description: t('AntumiToolSettings.wakesDescription') }),
  conversationLink: () => ({ label: t('AntumiToolSettings.conversationLink'), description: t('AntumiToolSettings.conversationLinkDescription') }),
  devices: () => ({ label: t('AntumiToolSettings.devices'), description: t('AntumiToolSettings.devicesDescription') }),
  profiles: () => ({ label: t('AntumiToolSettings.profiles'), description: t('AntumiToolSettings.profilesDescription') }),
  squads: () => ({ label: t('AntumiToolSettings.squads'), description: t('AntumiToolSettings.squadsDescription') }),
  schedules: () => ({ label: t('AntumiToolSettings.schedules'), description: t('AntumiToolSettings.schedulesDescription') }),
  routines: () => ({ label: t('AntumiToolSettings.routines'), description: t('AntumiToolSettings.routinesDescription') }),
  skills: () => ({ label: t('AntumiToolSettings.skills'), description: t('AntumiToolSettings.skillsDescription') }),
  chatCommands: () => ({ label: t('AntumiToolSettings.chatCommands'), description: t('AntumiToolSettings.chatCommandsDescription') })
}

// The count leads, so a long description still shows how much a group adds.
const withCount = (count: number, description: string) => `${t('AntumiToolSettings.count', { count })} · ${description}`

function ToolGroupRow({ group, on, revealed }: { group: AntumiToolGroup; on: boolean; revealed?: boolean }) {
  const host = useHostKey()
  const text = TOOL_GROUP_TEXT[group]()
  // Known only where this window follows the emulators; unknown says nothing.
  const emulatorsOff = useCore((s) => group === 'devices' && s.devices?.enabled === false)
  return (
    <SettingsRow
      revealed={revealed}
      label={text.label}
      description={withCount(ANTUMI_TOOL_COUNTS[group], emulatorsOff ? `${text.description} ${t('AntumiToolSettings.devicesOff')}` : text.description)}
      control={(labelId) => (
        <Toggle labelId={labelId} checked={on} onChange={(next) => void setChatSettings(host, { antumiTools: { [group]: next } })} />
      )}
    />
  )
}

function AntumiToolSettings() {
  const host = useHostKey()
  const chatSettings = useCore((s) => s.chatSettings)
  const groups = chatSettings?.antumiTools
  const emulators = useCore((s) => s.rpc?.features.includes('devices') ?? false)
  const on = antumiToolsOn(groups)
  // Folded like the per-agent limits: what is on still reads at a glance.
  // A link about teams opens it, for the row that edits them.
  const forTeams = useWindow((s) => s.settingsSection === TEAM_TOOLS_LINK)
  const [managementOpen, setManagementOpen] = useState(forTeams)
  const managing = MANAGEMENT_TOOL_GROUPS.filter((group) => on[group])
  const managementCount = MANAGEMENT_TOOL_GROUPS.reduce((sum, group) => sum + ANTUMI_TOOL_COUNTS[group], 0)
  return (
    <>
      {chatSettings?.userTodos !== undefined && (
        <SettingsRow
          label={t('AntumiToolSettings.todos')}
          description={withCount(TODO_TOOLS.length, t('AntumiToolSettings.todosDescription'))}
          control={(labelId) => (
            <Toggle labelId={labelId} checked={chatSettings.userTodos ?? true} onChange={(next) => void setChatSettings(host, { userTodos: next })} />
          )}
        />
      )}
      {chatSettings?.allowAgentFast !== undefined && (
        <SettingsRow
          label={t('AntumiToolSettings.fast')}
          description={t('AntumiToolSettings.fastDescription')}
          control={(labelId) => (
            <Toggle labelId={labelId} checked={chatSettings.allowAgentFast ?? false} onChange={(next) => void setChatSettings(host, { allowAgentFast: next })} />
          )}
        />
      )}
      {chatSettings?.readHistory !== undefined && (
        <SettingsRow
          label={t('AntumiToolSettings.history')}
          description={withCount(HISTORY_TOOLS.length, t('AntumiToolSettings.historyDescription'))}
          control={(labelId) => (
            <Toggle labelId={labelId} checked={chatSettings.readHistory ?? true} onChange={(next) => void setChatSettings(host, { readHistory: next })} />
          )}
        />
      )}
      {/* A group an older core does not name is one it serves whatever is set. */}
      {groups !== undefined && ANTUMI_TOOL_GROUPS.filter((group) => groups[group] !== undefined && !isManagementToolGroup(group) && (group !== 'devices' || emulators)).map((group) => (
        <ToolGroupRow key={group} group={group} on={on[group]} revealed={forTeams && group === 'squadCalls'} />
      ))}
      {groups !== undefined && (
        <SettingsRow
          label={t('AntumiToolSettings.management')}
          description={withCount(managementCount, managing.length === 0
            ? t('AntumiToolSettings.managementAllOff')
            : t('AntumiToolSettings.managementOn', { value1: managing.map((group) => TOOL_GROUP_TEXT[group]().label).join(t('labels.listSeparator')) }))}
          control={() => (
            <button type="button" className="button ghost" aria-expanded={managementOpen} onClick={() => setManagementOpen(!managementOpen)}>
              {t(managementOpen ? 'ChatPlan.collapse' : 'SettingsPage.adjust')}
            </button>
          )}
        />
      )}
      {groups !== undefined && managementOpen && MANAGEMENT_TOOL_GROUPS.map((group) => (
        <ToolGroupRow key={group} group={group} on={on[group]} revealed={forTeams && group === 'squads'} />
      ))}
    </>
  )
}

const isolatedHistoryDescriptions: Partial<Record<AgentKind, () => string>> = {
  opencode: () => t('ConversationSettings.opencodeIsolationCredentials'),
  gemini: () => t('ConversationSettings.geminiIsolationCredentials'),
  hermes: () => t('ConversationSettings.hermesIsolationCredentials')
}

function useHistoryIsolationShown(): boolean {
  return useCore((s) => s.chatSettings?.isolatedHistoryByAgent !== undefined || s.chatSettings?.isolatedHistory !== undefined)
}

function ConversationIsolationSettings() {
  const host = useHostKey()
  const isolation = useCore((s) => s.chatSettings?.isolatedHistoryByAgent)
  const codexIsolation = useCore((s) => s.chatSettings?.isolatedHistory)
  const detected = detectedAgents(useCore((s) => s.environment))
  const agents = AGENT_KINDS.filter((agent) => isolation === undefined ? agent === 'codex' : agentDescriptor(agent).capabilities.isolatedHistory)
  const isolated = (agent: AgentKind) => isolation?.[agent] ?? (agent === 'codex' && (codexIsolation ?? false))
  const missing = agents.filter((agent) => !detected.includes(agent))
  const row = (agent: AgentKind) => {
    const description = isolatedHistoryDescriptions[agent]
    return <SettingsRow
      key={agent}
      label={agentLabel(agent)}
      description={description?.()}
      control={(labelId) => (
        <Toggle
          labelId={labelId}
          checked={isolated(agent)}
          onChange={(enabled) => void setChatSettings(host, isolation === undefined ? { isolatedHistory: enabled } : { isolatedHistoryByAgent: { [agent]: enabled } })}
        />
      )}
    />
  }
  return (
    <>
      {agents.filter((agent) => detected.includes(agent)).map(row)}
      {missing.length > 0 && (
        <details className="settings-disclosure settings-missing-agents" open={missing.some(isolated) || undefined}>
          <summary>{t('AgentProxy.notInstalledGroup', { count: missing.length })}</summary>
          {missing.map(row)}
        </details>
      )}
    </>
  )
}

function ConversationGeneralSettings() {
  const chatSettings = useCore((s) => s.chatSettings)
  const installed = useInstalledAgents()
  return (
    <>
      <ChosenComputersRows>
        <SettingsGroup title={t('ConversationSettings.titlesAndArchiving')} icon={<ChatIcon />}>
          <TitleNamingSettings />
          <AutoArchiveSettings />
        </SettingsGroup>
      </ChosenComputersRows>
      <ChosenComputersRows quiet>
        <SettingsGroup title={t('ConversationSettings.worktreesAndTasks')} icon={<WorktreeIcon />}>
          <WorktreeRootSettings />
          <WorktreeCleanSettings />
          <PullRequestSettings />
        </SettingsGroup>
      </ChosenComputersRows>
      <SettingsGroup title={t('ConversationSettings.translationAndPrompts')} icon={<TranslateIcon />}>
        <TranslationRows />
        <PromptEnhanceSettings />
      </SettingsGroup>
      <ChosenComputersRows quiet><SettingsGroup><SettingsRow
        label={t('SettingsPage.modelForQuickTasks_1609')}
        description={t('SettingsPage.useThisAgentSModelForTranslationCommit')}
        control={() => (
          <span className="quick-models">
            {installed.map((agent) => <QuickModelPicker key={agent} agent={agent} />)}
          </span>
        )}
      /></SettingsGroup></ChosenComputersRows>
    </>
  )
}

function ProjectSettings() {
  const away = useHostAway() !== null
  const perform = usePerform()
  const connected = useCore((s) => s.connection === 'connected')
  const [projects, setProjects] = useState<string[] | null>(null)

  useEffect(() => {
    if (connected) {
      void perform((rpc) => rpc.call('projects.recent', {})).then((recent) => setProjects(recent ?? []))
    }
  }, [connected, perform])

  const forget = async (projectPath: string) => {
    if (await perform((rpc) => rpc.call('projects.forget', { path: projectPath }))) {
      setProjects((current) => current?.filter((entry) => entry !== projectPath) ?? null)
    }
  }

  const empty = !connected ? t('ChatCommandSettings.connectToAntumiCoreToView')
    : projects === null ? t('DashboardPanel.loading')
    : projects.length === 0 ? t('SettingsPage.noRecentProjectsProjectsAddedToTasksOr') : null
  return (
    <>
      {(empty === null || away) && <ThisComputersRows><ProjectIconStyleRow /></ThisComputersRows>}
      <ChosenComputersRows>
        {empty !== null ? <p className="settings-empty">{empty}</p> : (
          <ul className="settings-project-list">
            {projects?.map((projectPath) => <ProjectRow key={projectPath} projectPath={projectPath} onForget={() => void forget(projectPath)} />)}
          </ul>
        )}
      </ChosenComputersRows>
    </>
  )
}

function ProjectIconStyleRow() {
  const style = usePreferences((state) => state.projectIconStyle)
  return <SettingsRow
    label={t('ProjectIconStyle.label')}
    control={(labelId) => <Segmented labelId={labelId} value={style} onChange={(next) => setPreference('projectIconStyle', next)} options={[
      { value: 'auto', label: t('ProjectIconStyle.auto') },
      { value: 'letters', label: t('ProjectIconStyle.letters') },
      { value: 'folder', label: t('ProjectIconStyle.folder') }
    ]} />}
  />
}

// What a project's config holds, in a few words; asked of core when the row shows and after a save.
function ProjectRow({ projectPath, onForget }: { projectPath: string; onForget: () => void }) {
  const host = useHostKey()
  const editable = useProjectConfigEditSupported()
  const worktreeRoot = useProjectWorktreeRootsSupported()
  const codingRules = useCodingRulesSupported()
  const rpc = useCore((s) => s.rpc)
  const [summary, setSummary] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [editingRoot, setEditingRoot] = useState(false)
  const [reads, setReads] = useState(0)
  const [renaming, setRenaming] = useState(false)
  useEffect(() => {
    if (!rpc || !editable) return
    let current = true
    rpc.call('projects.config', { path: projectPath }).then(
      (info) => { if (current) setSummary(info ? projectConfigSummary(info.config) : null) },
      () => { if (current) setSummary(t('SettingsPage.invalidFormat')) }
    )
    return () => { current = false }
  }, [rpc, editable, projectPath, reads])
  return (
    <li className="settings-project">
      <ProjectIcon path={projectPath} />
      {renaming
        ? <TitleEditor title={projectName(host, projectPath)} label={t('ConversationList.projectName')} maxLength={MAX_PROJECT_NAME} onSave={(name) => renameProject(host, projectPath, name)} onDone={() => setRenaming(false)} />
        : <span className="settings-project-name">{projectName(host, projectPath)}</span>}
      <span className="settings-project-path mono" title={projectPath}>
        {projectPath}
      </span>
      {summary && <span className="settings-project-config muted">{summary}</span>}
      <ProjectColorPicker path={projectPath} />
      <span className="settings-project-actions">
        <button type="button" className="tool-button" aria-label={t('ConversationActions.rename')} data-tooltip={t('ConversationActions.rename')} onClick={() => setRenaming(true)}><PenLineIcon /></button>
        {codingRules && !editable && <button type="button" className="tool-button" aria-label={t('CodingRules.title')} data-tooltip={t('CodingRules.title')} onClick={() => openHostSettings(host, 'coding-rules', { host, path: projectPath })}><RulesIcon /></button>}
        {editable && <button type="button" className="tool-button" aria-label={t('ProjectConfigDialog.projectConfiguration')} data-tooltip={t('ProjectConfigDialog.projectConfiguration')} onClick={() => setEditing(true)}><NutIcon /></button>}
        {worktreeRoot && <button type="button" className="tool-button" aria-label={t('WorktreeRootSettings.label')} data-tooltip={t('WorktreeRootSettings.label')} onClick={() => setEditingRoot(true)}><WorktreeIcon /></button>}
        <button type="button" className="tool-button" aria-label={t('ChatQuoteCards.remove')} data-tooltip={t('ChatQuoteCards.remove')} data-tooltip-side="top-end" onClick={onForget}><CloseCircleIcon /></button>
      </span>
      {editing && <ProjectConfigDialog projectPath={projectPath} onClose={() => setEditing(false)} onSaved={() => setReads((count) => count + 1)} />}
      {editingRoot && <ProjectWorktreeRootDialog projectPath={projectPath} name={projectName(host, projectPath)} onClose={() => setEditingRoot(false)} />}
    </li>
  )
}

// Read when the section opens and after each change: the wire log grows while agents run.
function DebugSettings() {
  const host = useHostKey()
  const perform = usePerform()
  const rpc = useCore((s) => s.rpc)
  const wireLog = useCore((s) => s.chatSettings?.wireLog ?? false)
  const [usage, setUsage] = useState<WireUsage | null>(null)
  const [clearing, setClearing] = useState(false)
  useEffect(() => {
    if (!rpc) return
    let current = true
    void rpc.call('debug.wireUsage', {}).then((found) => { if (current) setUsage(found) }, () => {})
    return () => { current = false }
  }, [rpc, wireLog])
  const clear = async () => {
    if (!rpc || clearing) return
    setClearing(true)
    const left = await perform((connection) => connection.call('debug.clearWire', {}))
    if (left) setUsage(left)
    setClearing(false)
  }
  return (
    <>
      <SettingsRow
        label={t('SettingsPage.recordRawAgentTraffic')}
        description={t('SettingsPage.recordEveryIncomingAndOutgoingLineIncludingStderr')}
        control={(labelId) => <Toggle labelId={labelId} checked={wireLog} onChange={(next) => void setChatSettings(host, { wireLog: next })} />}
      />
      <SettingsRow
        label={t('SettingsPage.alreadyRecorded')}
        description={t('SettingsPage.storedInAntumiSessionsSessionWireUpTo', { value1: usage ? t('SettingsPage.segmentsTotal', { value1: usage.files, value2: formatBytes(usage.bytes) }) : '' })}
        control={() => (
          <button type="button" className="button" disabled={clearing || !usage || usage.files === 0} onClick={() => void clear()}>{t('SettingsPage.deleteAll')}</button>
        )}
      />
    </>
  )
}

const CONNECTION_TEXT = localized(() => ({ connected: t('SettingsPage.connected'), connecting: t('SettingsPage.connecting'), 'waiting-for-core': t('SettingsPage.waitingForCoreToStart') } as const))

// Not an agent, but every task needs it for its worktree: what core found, and how to install it.
function GitRow() {
  const git = useCore((s) => s.environment?.checks.find((check) => check.tool === 'git'))
  if (!git) return null
  const missing = git.status === 'missing'
  return (
    <SettingsRow
      label="Git"
      description={missing ? t('SettingsPage.eachTaskRunsInItsOwnWorktreeWhich') : (git.path ?? undefined)}
      control={() => (
        <span className="git-status">
          <span className="environment-pill" data-level={missing ? 'danger' : 'ok'}>{checkStatusText(git)}</span>
          {missing && (
            <span className="environment-fix">
              <GitInstallHint />
            </span>
          )}
        </span>
      )}
    />
  )
}

function AboutSettings() {
  // What runs, not what the renderer was built from: a beta build sets its own version.
  const [version, setVersion] = useState(packageJson.version)
  useEffect(() => {
    void appVersion().then((running) => { if (running) setVersion(running) })
  }, [])
  return (
    <>
      <SettingsRow label={t('SettingsPage.desktopVersion')} control={() => <span className="mono">{version}</span>} />
      <UpdateSettings />
      <SettingsRow label={t('SettingsPage.protocolVersion')} control={() => <span className="mono">{PROTOCOL_VERSION}</span>} />
    </>
  )
}

const AboutAndBackendSettings = () => (
  <>
    <ThisComputersRows><OnThisComputer><AboutSettings /></OnThisComputer></ThisComputersRows>
    <ChosenComputersRows><BackendRows /></ChosenComputersRows>
  </>
)

function BackendRows() {
  const connection = useCore((s) => s.connection)
  const failure = useCore((s) => s.connectionError)
  return (
    <>
      <SettingsRow
        label="Antumi core"
        // Selectable here, unlike the status bar's tooltip, so it can go into a bug report.
        description={connection === 'connecting' && failure ? t('StatusBar.lastConnectionFailure', { value1: failure }) : undefined}
        control={() => (
          <span className="connection" data-state={connection}>
            <span className="connection-dot" aria-hidden="true" />
            {CONNECTION_TEXT[connection]}
          </span>
        )}
      />
      <GitRow />
    </>
  )
}

// Whose settings are, which shows once the window is on several computers: this one's (its looks and
// shortcuts, kept in preferences.ts or by main), the chosen one's (whatever goes through a core or is in
// host-preferences.ts), or some of each, every row of which is in settings-rows.test.ts.
type Place = 'computer' | 'host' | 'mixed'

type SettingsPanel = {
  id: string
  title: string
  description?: string
  // In its place where the settings shown are another computer's, for one that says where it is.
  descriptionThere?: (host: string) => string
  keywords?: readonly string[]
  // The rest of them, which name this computer's rows on a page with both (settings-search.ts).
  own?: readonly string[]
  // Whose this tab or page is, where its section has both.
  place?: Place
  Body: (props: { selectedId: string; onSelect: (id: string) => void }) => ReactElement
  grouped?: true
}

type Section = SettingsPanel & {
  place: Place
  group: string
  Icon: () => ReactElement
  tabs?: readonly SettingsPanel[]
  // A page the section's heading opens; back names the way out of it.
  action?: SettingsPanel & { back: string }
  // Parts of the page that search and links reach by their own id (settings-search.ts).
  rows?: readonly SettingsPanel[]
}

// Off for most, and its settings bring the stage, the lines and their styles: loaded when opened.
const LazyDanmakuSettings = lazy(() => import('./DanmakuSettings').then((module) => ({ default: module.DanmakuSettings })))
function DanmakuSettings() {
  return (
    <Suspense fallback={null}>
      <LazyDanmakuSettings />
    </Suspense>
  )
}

const DANMAKU_SEARCH_TERMS = localized(() => [t('Danmaku.title'), t('Danmaku.description'), 'danmaku', 'bullet', 'commentary', '弹幕', '吐槽'])
// Those that name how the lines look and speak, which is this computer's.
const DANMAKU_OWN_TERMS = localized(() => [
  t('Danmaku.scope'), t('Danmaku.areaPercent'), t('Danmaku.maxVisible'),
  'roast', 'encourage', 'skin', '毒舌', '激励', '抽象', '自定义人设', '混合', '皮肤'
])

const hasNativeNotifications = (): boolean => canNotify() || canShowRequestPopup()
const ComputerNotificationSettings = () => <ThisComputersRows><SettingsGroup><NativeNotificationRows /></SettingsGroup></ThisComputersRows>

const webhookSearchTerms = () => [t('Webhook.tab'), t('MobileSettings.pushUrl'), 'ntfy',
  t('Webhook.platform.dingtalk'), t('Webhook.platform.feishu'), t('Webhook.platform.wecom'), 'Slack', 'Lark']

function NotificationSettings({ selectedId, onSelect }: { selectedId: string; onSelect: (id: string) => void }) {
  const id = useId()
  const away = useHostAway() !== null
  const webhooks = useCore((s) => s.rpc?.features.includes('webhook-notices')) || away
  const native = hasNativeNotifications()
  if (!native && !webhooks) return <DanmakuSettings />

  const tabs = [
    ...(native ? [{ id: 'notifications', label: t('SettingsPage.notificationGeneral'), panel: <ComputerNotificationSettings /> }] : []),
    { id: 'danmaku', label: t('Danmaku.title'), panel: <DanmakuSettings /> },
    ...(webhooks ? [{ id: 'webhooks', label: t('Webhook.tab'), panel: <ChosenComputersRows><WebhookSettings /></ChosenComputersRows> }] : [])
  ]
  const onTabsKey = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const index = tabs.findIndex((tab) => tab.id === selectedId)
        next = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
        break
      }
      case 'Home': next = 0; break
      case 'End': next = tabs.length - 1; break
      default: return
    }
    const tab = tabs[next]
    if (!tab) return
    event.preventDefault()
    onSelect(tab.id)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <>
      <div className="segmented notification-settings-tabs" role="tablist" aria-label={t('SettingsPage.notifications')} onKeyDown={onTabsKey}>
        {tabs.map((tab) => (
          <button key={tab.id} id={`${id}-tab-${tab.id}`} type="button" role="tab" aria-selected={tab.id === selectedId}
            aria-controls={`${id}-panel-${tab.id}`} tabIndex={tab.id === selectedId ? 0 : -1} onClick={() => onSelect(tab.id)}>
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div key={tab.id} id={`${id}-panel-${tab.id}`} role="tabpanel" aria-labelledby={`${id}-tab-${tab.id}`} hidden={tab.id !== selectedId} tabIndex={0}>
          {tab.id === selectedId && tab.panel}
        </div>
      ))}
    </>
  )
}

const SECTIONS: readonly Section[] = localized(() => ([
  {
    id: 'appearance',
    place: 'computer',
    group: t('SettingsPage.interface'),
    title: t('SettingsPage.appearance'),
    description: t('SettingsPage.colorsChatAndTerminalDisplay'),
    keywords: [t('MarkdownTheme.reading'), 'Markdown', 'md', t('MarkdownTheme.title'), t('SettingsPage.theme'), t('SettingsPage.light'), t('SettingsPage.dark'), t('SettingsPage.system'), t('SettingsPage.colors'), t('SettingsPage.palette'), t('SettingsPage.terminal'), t('SettingsPage.code'), t('SettingsPage.fontSize'), t('SettingsPage.font'), t('SettingsPage.lineHeight'), t('SettingsPage.prompt'), 'zsh', t('SettingsPage.chat'), t('SettingsPage.width'), t('SettingsPage.fullWidth'), t('FileSource.fold'), t('ModelBreakdown.turns'), t('SettingsPage.worked'), t('SettingsPage.chineseFont'), t('SettingsControls.resetToDefault_1523'), t('CjkFontPicker.default')],
    Icon: ContrastIcon,
    Body: AppearanceSettings,
    grouped: true
  },
  {
    id: 'pet',
    place: 'computer',
    group: t('SettingsPage.interface'),
    title: t('Pet.title'),
    description: t('Pet.description'),
    keywords: ['pet', 'pets', 'mascot', 'companion', 'hud', 'dnd', 'mini', 'desktop', 'moss', 'zip', 'clay', '宠物', '桌面宠物', '伴侣', '蚂蚁', '吉祥物', '毛毡', '软陶', '漫画', '状态面板', '权限气泡', '勿扰', '迷你模式', '贴边', '透明度', '音效', '位置记忆', 'custom', 'sprite', '自定义', '素材', '规范', t('Pet.size'), t('Pet.opacity'), t('Pet.mode'), t('Pet.activity'), t('Pet.dnd'), t('Pet.hudToggle'), t('Pet.permissionBubbleToggle'), t('Pet.edgeSnap'), t('Pet.notifySound'), t('Pet.createYourOwn')],
    Icon: SparkIcon,
    Body: PetSettings,
    grouped: true
  },
  {
    id: 'usage',
    place: 'mixed',
    group: t('SettingsPage.interface'),
    title: t('SettingsPage.usageQuota'),
    description: t('SettingsPage.agentSubscriptionQuotaInTheStatusBar'),
    own: [t('SettingsPage.statusBar'), t('SettingsPage.percentage'), t('SettingsPage.used'), t('SettingsPage.remaining')],
    keywords: [t('SettingsPage.quota'), t('SettingsPage.usageKeyword'), t('SettingsPage.reset'), t('SettingsPage.serviceWideReset'), t('SettingsPage.announcement'), 'limitreset', ...AGENT_KINDS],
    Icon: GaugeIcon,
    Body: UsageSettings,
    grouped: true
  },
  {
    id: 'notifications',
    place: 'mixed',
    group: t('SettingsPage.interface'),
    title: t('SettingsPage.notifications'),
    description: t('SettingsPage.howToNotifyYouWhenAgentsNeedYou'),
    own: [t('SettingsPage.notificationGeneral'), t('SettingsPage.systemNotifications'), t('SettingsPage.alert'), t('SettingsPage.badge'), 'dock', t('SettingsPage.foreground'), t('chatTools.wait'), t('SettingsPage.confirm'), t('SettingsPage.finished'), t('SettingsPage.unexpectedExit'), t('SettingsPage.popup'), t('SettingsPage.card'), t('SettingsPage.top'), t('SettingsPage.approval'), t('approvalChoiceText.allow')],
    Icon: BellIcon,
    Body: NotificationSettings,
    grouped: true
  },
  {
    id: 'keyboard-shortcuts',
    place: 'computer',
    group: t('SettingsPage.interface'),
    title: t('KeyboardShortcuts.title'),
    description: t('KeyboardShortcuts.description'),
    keywords: ['keyboard', 'shortcut', 'hotkey', '快捷键', '键盘', '文件栏', '终端栏', '浏览器栏', 'Ctrl', 'Command', t('KeyboardShortcuts.files'), t('KeyboardShortcuts.terminal'), t('KeyboardShortcuts.browser')],
    Icon: BoltIcon,
    Body: KeyboardShortcutSettings,
    grouped: true
  },
  {
    id: 'agents',
    place: 'host',
    group: t('AgentProfiles.title'),
    title: t('SettingsPage.localAgents'),
    description: t('SettingsPage.installationSignInAndDefaultsForAgentExecution'),
    keywords: ['agent', '本机 Agent', 'Local Agents', '编程智能体', 'coding agents', t('ConversationList.agent'), t('SettingsPage.local'), t('InstalledAgentsSettings.installed'), t('AgentPicker.notInstalled'), t('SettingsPage.install'), t('SettingsPage.signIn'), t('SettingsPage.version'), t('SettingsPage.scan'), t('SettingsPage.environment'), t('SettingsPage.check'), 'path', t('SettingsPage.notFound'), t('RoutinesSection.enable'), t('SettingsPage.disable'), t('ClaudeAutoCompactSettings.window'), 'auto-compaction', 'chrome', t('SettingsPage.letClaudeCodeUseYourChrome'), t('SettingsPage.promptSuggestions'), t('SettingsPage.showPredictions'), ...AGENT_KINDS],
    Icon: RobotIcon,
    Body: AgentSettings,
    grouped: true
  },
  {
    id: 'projects',
    place: 'mixed',
    group: t('SettingsPage.workspace'),
    title: t('ChatMentionMenu.project'),
    description: t('SettingsPage.recentProjectsFilesCopiedIntoNewWorktreesSetup'),
    keywords: [t('ChatMentionMenu.project'), t('SettingsPage.repository'), t('ProjectPicker.recent'), t('SettingsPage.path'), t('SettingsPage.folder'), t('ProjectConfigDialog.projectConfiguration'), 'setup', 'check', 'worktree', t('CopyButton.copy'), '.env', t('SettingsPage.installDependencies'), t('SettingsPage.tests'), t('SettingsPage.review')],
    Icon: FolderIcon,
    Body: ProjectSettings
  },
  {
    id: 'support',
    place: 'computer',
    group: t('ChatFontPicker.other'),
    title: t('SupportSettings.title'),
    description: t('SupportSettings.description'),
    keywords: [t('SupportSettings.wechat'), t('SupportSettings.sponsor'), t('SupportSettings.openSponsor'), t('ContactAuthor.title'), t('ProjectStar.title'), t('SupportSettings.share'), t('SupportSettings.copyShare'), t('SettingsPage.projectWebsite'), t('SupportSettings.website'), t('SupportSettings.copyEmail', { email: PROJECT_EMAIL }), t('SupportSettings.feedback'), t('SupportSettings.community'), 'star', 'GitHub', 'share', 'feedback', 'support', 'community', 'issues'],
    Icon: MegaphoneIcon,
    grouped: true,
    Body: SupportSettings
  },
  {
    id: 'about',
    place: 'mixed',
    group: t('ChatFontPicker.other'),
    title: t('AppUpdate.updates'),
    description: t('SettingsPage.versionsUpdatesConnectionAndGit'),
    own: ['about', '关于', t('SettingsPage.version'), t('AppUpdate.checkNow'), t('AppUpdate.automatic'), t('AppUpdate.prerelease'), t('SettingsPage.protocol')],
    keywords: [t('SettingsPage.connection'), 'core', 'git', t('SettingsPage.environment')],
    Icon: ArrowUpIcon,
    Body: AboutAndBackendSettings
  }
]))

function generalSection(loginItem: boolean, closeBehavior: boolean, storage: boolean): Section {
  return {
    id: 'general',
    place: storage ? 'mixed' : 'computer',
    group: t('SettingsPage.interface'),
    title: t('SettingsPage.general'),
    description: t('SettingsPage.generalDescription'),
    own: [
      'language', 'locale', ...OFFERED_LANGUAGES.map(nativeLanguageName), '语言', t('language.interfaceLanguage'),
      'performance', 'battery', '性能', '省电', t('SettingsPage.playBackgroundAnimations'), t('SettingsPage.playBackgroundAnimationsDescription'),
      ...(loginItem ? [
        'startup', 'launch', 'login', 'boot', 'autostart', 'auto start', '启动', '开机', '登录', '自动启动',
        t('Startup.title'), t('Startup.openAtLoginLabel')
      ] : []),
      ...(closeBehavior ? [
        'tray', 'system tray', 'close', 'window', 'minimize', 'quit', 'exit', 'ask',
        '托盘', '系统托盘', '关闭', '退出', '窗口', '询问',
        t('WindowTray.title'), t('WindowTray.closeActionLabel'), t('WindowTray.optionTray'), t('WindowTray.optionQuit'), t('WindowTray.optionAsk')
      ] : [])
    ],
    keywords: storage ? [
      'storage', 'disk', 'attachments', 'images', 'clean', '存储', '空间', '附件', '图片', '清理', '磁盘',
      t('StorageSettings.title'), t('StorageSettings.description'), t('StorageSettings.attachments'), t('StorageSettings.automatic'), t('StorageSettings.sweep')
    ] : [],
    Icon: TuningIcon,
    Body: storage ? GeneralAndStorageSettings : GeneralSettings,
    grouped: true
  }
}

const RUN_PANEL: SettingsPanel = localized(() => ({
  id: 'run',
  title: t('ChatCodeRun.run'),
  description: t('SettingsPage.runDescription'),
  keywords: [
    t('SettingsPage.maximumConcurrentAgents'), t('SettingsPage.perAgentLimits'), t('SettingsPage.keepComputerAwake'),
    '并发', 'concurrency', 'awake', t('ChatPlan.execute'), t('GitInspector.task'), t('SettingsPage.planning'), ...AGENT_KINDS
  ],
  Body: RunSettings
}))

// Keep the permissions id for links from scheduled runs and the setup guide.
const PERMISSIONS_PANEL: SettingsPanel = localized(() => ({
  id: 'permissions',
  title: t('SettingsPage.permissions'),
  description: t('SettingsPage.permissionsDescription'),
  keywords: [
    'permission', t('SettingsPage.defaultPermissionMode'), t('SettingsPage.defaultPermissionKeepExisting'), t('SettingsPage.scheduledRunPermissions'),
    t('SettingsPage.unattended'), t('OverviewView.schedules'), t('SettingsPage.access')
  ],
  Body: PermissionSettings
}))

const ANTUMI_TOOLS_PANEL: SettingsPanel = localized(() => ({
  id: 'antumi-tools',
  title: t('AntumiToolSettings.builtInTools'),
  description: t('AntumiToolSettings.description'),
  keywords: [
    t('AntumiToolSettings.title'), 'mcp', 'tool', 'tools', t('SettingsPage.tools'), t('chatTools.toDos'), 'todo', t('SettingsPage.records'), t('SettingsPage.history'),
    t('AntumiToolSettings.todos'), t('AntumiToolSettings.fast'), t('AntumiToolSettings.history'), t('AntumiToolSettings.terminal'), 'terminal', t('AntumiToolSettings.pullRequests'), 'pull request', 'PR',
    t('AntumiToolSettings.browser'), 'browser', t('AntumiToolSettings.management'), t('AntumiToolSettings.profiles'), t('AntumiToolSettings.squads'), t('AntumiToolSettings.schedules'), t('AntumiToolSettings.routines'), t('AntumiToolSettings.skills'), t('AntumiToolSettings.chatCommands'), t('OverviewView.schedules'), 'antigravity', 'token', 'context'
  ],
  Body: AntumiToolSettings
}))

// How conversations behave: suggestions, titles, archiving, translation, the quick-task model.
const CONVERSATION_SECTION: Section = localized(() => ({
  id: 'conversation',
  place: 'mixed',
  group: t('SettingsPage.workspace'),
  title: t('sidebar.conversations'),
  description: t('SettingsPage.conversationDescription'),
  keywords: [
    t('SettingsPage.chat'), t('BrowserPanel.conversation'),
    t('ConversationList.title'), t('SettingsPage.naming'),
    t('ConversationActions.rename'), t('SettingsPage.firstTurn'), t('SettingsPage.everyTurn'),
    t('ConversationActions.archive'), t('SettingsPage.autoArchive'), t('SettingsPage.inactive'),
    t('SettingsPage.cleanup'), t('AgentModelPicker.model'), t('SettingsPage.quick'),
    t('ConversationBranches.commitMessage'), t('DiscussionView.summary'), 'haiku'
  ],
  own: [
    t('ChatContextMenu.translate'), t('SettingsPage.language'), t('SettingsPage.chinese'), t('SettingsPage.english'), 'english',
    t('SettingsPage.japanese'), t('SettingsPage.korean'), t('SettingsPage.autoTranslate'), t('SettingsPage.original'),
    t('SettingsPage.translation'), t('PromptEnhance.enhance'), t('PromptEnhance.requirements'), 'prompt'
  ],
  Icon: ChatIcon,
  Body: ConversationGeneralSettings,
  grouped: true
}))

// On a core that keeps them: the user's own slash commands; it follows 会话.
const CHAT_COMMANDS_PANEL: SettingsPanel = localized(() => ({
  id: 'chat-commands',
  place: 'host',
  title: t('SettingsPage.chatCommands'),
  description: t('SettingsPage.savedPromptsAvailableWithInTheComposerEdit'),
  keywords: [t('chatTools.command'), t('SettingsPage.slash'), '/', t('ChatCommandSettings.prompt'), t('RoutinesSection.templates'), t('ChatCommandSettings.pin'), 'prompt', t('SettingsPage.chat'), t('BrowserPanel.conversation'), t('SettingsPage.shortcut')],
  Body: ChatCommandSettings,
  grouped: true
}))

function ProjectCodingRulesSettings() {
  const host = useHostKey()
  const projectPath = useWindow((state) => state.settingsCodingRulesProject?.host === host ? state.settingsCodingRulesProject.path : null)
  return <CodingRulesSettings key={projectPath} initialProjectPath={projectPath} />
}

// On a core with unified cross-agent coding rules: global & project rules, conflict precedence, and live preview.
const CODING_RULES_PANEL: SettingsPanel = localized(() => ({
  id: 'coding-rules',
  place: 'host',
  title: t('CodingRules.title'),
  description: t('CodingRules.description'),
  keywords: [t('CodingRules.title'), 'rules', 'coding rules', 'AGENTS.md', 'CLAUDE.md', '规范', '编码规范', '规则', '全局规则', '项目规则', ...AGENT_KINDS],
  Body: ProjectCodingRulesSettings,
  grouped: true
}))

// Built-in desktop voice input: microphone capture, VAD auto-segmentation and local/API STT.
const VOICE_SECTION: Section = localized(() => ({
  id: 'voice',
  place: 'computer',
  group: t('SettingsPage.workspace'),
  title: t('ReadAloud.voicePage'),
  description: t('ReadAloud.voicePageDescription'),
  keywords: [
    t('Voice.title'), 'voice', 'stt', 'speech', 'microphone', 'mic', 'vad', 'sensevoice', 'sherpa', 'whisper',
    'siliconflow', 'groq', '语音', '麦克风', '断句', '标点', '热词', '语音转文字', '离线模型'
  ],
  Icon: MicIcon,
  Body: VoiceSettings,
  grouped: true
}))

const READ_ALOUD_PANEL: SettingsPanel = localized(() => ({
  id: 'read-aloud',
  place: 'computer',
  title: t('ReadAloud.title'),
  description: t('ReadAloud.description'),
  keywords: [t('ReadAloud.title'), 'read aloud', 'tts', 'speech', 'kokoro', 'cosyvoice', 'qwen-tts', 'siliconflow', '朗读', '语音合成', '读出来', '百炼'],
  Body: ReadAloudSettings,
  grouped: true
}))

// On a core with a skills library: the Agent Skills it installs for agents; it opens 扩展.
const SKILLS_SECTION: Section = localized(() => ({
  id: 'skills',
  place: 'host',
  group: t('SettingsPage.extensions'),
  title: t('SettingsPage.skills'),
  description: t('SettingsPage.installAgentSkillsSkillMdFromGitRepositories'),
  keywords: [t('SettingsPage.skills'), 'skill', 'skills', t('SettingsPage.plugins'), 'plugin', 'obsidian', 'markdown', t('SettingsPage.install'), t('SettingsPage.update'), t('SettingsPage.rollback'), t('SettingsPage.repository'), 'git', ...AGENT_KINDS, t('WorkbuddyPlugins.title'), 'workbuddy'],
  Icon: BoltIcon,
  Body: SkillsSettingsSection,
  grouped: true
}))

// On a core that keeps them: the user's MCP servers, handed to agents at each start; it follows 技能.
const MCP_SECTION: Section = localized(() => ({
  id: 'mcp',
  place: 'host',
  group: t('SettingsPage.extensions'),
  title: 'MCP',
  description: t('SettingsPage.manageMcpServersShareThemWithSelectedAgents'),
  keywords: ['mcp', t('SettingsPage.servers'), 'server', t('SettingsPage.tools'), 'tool', t('SettingsPage.import'), t('SettingsPage.connection'), t('SettingsPage.tests'), 'token', t('SettingsPage.token'), t('McpSettingsSection.environmentVariables'), t('McpSettingsSection.requestHeaders'), ...AGENT_KINDS],
  Icon: PlugIcon,
  Body: McpSettingsSection,
  grouped: true
}))

// On a core that can carry settings between homes: what to export, and a file to preview and take in.
const CONFIG_TRANSFER_SECTION: Section = localized(() => ({
  id: 'config-transfer',
  place: 'host',
  group: t('SettingsPage.extensions'),
  title: t('SettingsPage.configTransfer'),
  description: t('SettingsPage.configTransferDescription'),
  keywords: ['export', 'import', 'config', 'migration', 'backup', '配置', '导出', '导入', '迁移', '备份', '智能体', '团队', 'MCP', '模型服务商', t('SettingsPage.import'), ...AGENT_KINDS],
  Icon: DownloadIcon,
  Body: ConfigTransferSettings,
  grouped: true
}))

// On a core that keeps them: the agents' accounts and switching between them; it follows 外部智能体.
const ACCOUNTS_SECTION: Section = localized(() => ({
  id: 'accounts',
  place: 'host',
  group: t('AgentProfiles.title'),
  title: t('AgentAccounts.title'),
  description: t('AgentAccounts.description'),
  keywords: [t('AgentAccounts.title'), 'account', 'login', t('AgentAccounts.signIn'), t('AgentAccounts.autoSwitch'), agentLabel('raccoon'), t('SettingsPage.raccoonLoginPoints'), 'quota', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'claude', 'codex'],
  Icon: PersonIcon,
  Body: AgentAccountSettings,
  grouped: true
}))

// Sessions the agents ran in a terminal, taken in as conversations.
const SESSION_IMPORT_PANEL: NonNullable<Section['action']> = localized(() => ({
  id: 'session-import',
  place: 'host',
  title: t('SettingsPage.sessionImport'),
  description: t('SettingsPage.sessionImportDescription'),
  descriptionThere: (host) => t('SettingsPage.sessionImportDescriptionThere', { host }),
  keywords: [t('SettingsPage.sessionImport'), t('SettingsPage.import'), t('BrowserPanel.conversation'), t('SettingsPage.terminal'), 'import', 'session', 'resume', 'terminal', 'cli', ...AGENT_KINDS],
  back: t('SettingsPage.backToConversations'),
  Body: SessionImportSettings
}))

// Projects, their setups and sessions kept in another app that runs agents.
const WORKBENCH_IMPORT_PANEL: NonNullable<Section['action']> = localized(() => ({
  id: 'workbench-import',
  place: 'host',
  title: t('WorkbenchImport.title'),
  description: t('WorkbenchImport.description'),
  keywords: [t('WorkbenchImport.title'), t('SettingsPage.import'), 'import', 'migrate', 'migration', '迁移', 'orca', 't3', 't3 code'],
  back: t('WorkbenchImport.back'),
  Body: WorkbenchImportSettings
}))

// On a core that keeps them: third-party coding plans agents can run on; it follows 账号.
const MODEL_PROVIDERS_SECTION: Section = localized(() => ({
  id: 'model-providers',
  place: 'host',
  group: t('AgentProfiles.title'),
  title: t('SettingsPage.modelProviders'),
  description: t('SettingsPage.modelProvidersDescription'),
  keywords: [t('SettingsPage.modelProviders'), 'provider', 'api key', 'key', t('ModelProviderSettings.plan'), 'coding plan', '火山', 'volcengine', 'ark', 'glm', '智谱', 'z.ai', 'kimi', 'minimax', 'anthropic', 'openai', ...AGENT_KINDS],
  Icon: CloudIcon,
  Body: ModelProviderSettings,
  grouped: true
}))

// The proxy used by external Agent CLIs.
const AGENT_PROXY_PANEL: SettingsPanel = localized(() => ({
  id: 'agent-proxy',
  title: t('AgentProxy.title'),
  description: t('AgentProxy.description'),
  keywords: [t('AgentProxy.title'), 'proxy', '代理', 'http', 'https', 'socks5', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'TUN', t('AgentProxy.modeSystem'), t('AgentProxy.modeManual'), t('AgentProxy.modeNone'), ...AGENT_KINDS],
  Body: AgentProxySettings,
  grouped: true
}))

// On a core that keeps a wire log: whether it does, and what it holds.
const DEBUG_SECTION: Section = localized(() => ({
  id: 'debug',
  place: 'host',
  group: t('ChatFontPicker.other'),
  title: t('SettingsPage.debug'),
  description: t('SettingsPage.rawDataExchangedBetweenAntumiAndAgents'),
  keywords: [t('SettingsPage.debug'), 'debug', t('Inspector.rawData'), t('SettingsPage.logs'), 'log', 'stdout', 'stderr', 'stdin', 'json', t('SettingsPage.protocol'), t('SettingsPage.traffic'), 'wire'],
  Icon: BugIcon,
  Body: DebugSettings
}))

// The user's local notes, on a core that hands them to agents; it sits before the browser.
const KNOWLEDGE_SECTION: Section = localized(() => ({
  id: 'knowledge',
  place: 'host',
  group: t('SettingsPage.integrations'),
  title: t('SettingsPage.knowledgeBase'),
  description: t('SettingsPage.connectAMarkdownFolderOrObsidianVaultSo'),
  keywords: [t('SettingsPage.knowledgeBase'), 'obsidian', 'vault', t('SettingsPage.notes'), t('DiscussionView.summary'), t('SettingsPage.records'), 'markdown', t('SettingsPage.wikilinks'), t('SettingsPage.integrations')],
  Icon: BookIcon,
  Body: KnowledgeBaseSettings
}))

// The browser Antumi hosts for chat agents, where core offers one; it follows the task sources.
const BROWSER_SECTION: Section = localized(() => ({
  id: 'browser',
  place: 'mixed',
  group: t('SettingsPage.integrations'),
  title: t('BrowserSidePanel.browser'),
  description: t('SettingsPage.builtInBrowserUsedByAgents'),
  keywords: [t('BrowserSidePanel.browser'), 'chromium', t('SettingsPage.webPages'), t('chatTools.screenshot'), t('SettingsPage.install'), t('SettingsPage.integrations')],
  own: [t('SettingsPage.panel')],
  Icon: GlobeIcon,
  Body: BrowserRows
}))

// This computer's phone emulators, where its core shows them.
const DEVICES_SECTION: Section = localized(() => ({
  id: 'devices',
  place: 'computer',
  group: t('SettingsPage.integrations'),
  title: t('DeviceSettings.title'),
  description: t('DeviceSettings.description'),
  keywords: [t('DeviceSettings.title'), 'emulator', 'simulator', 'Android', 'HarmonyOS', 'iOS', 'Xcode', 'DevEco', 'adb', '模拟器', '鸿蒙', '手机'],
  Icon: EmulatorIcon,
  Body: DeviceSettings
}))

const BACKEND_LOCATION_SECTION: Section = localized(() => ({
  id: 'backend-location',
  place: 'computer',
  group: t('SettingsPage.workspace'),
  title: t('BackendLocation.title'),
  description: t('BackendLocation.description'),
  keywords: ['wsl', 'wsl 2', 'linux', 'ubuntu', 'debian', 'node', 'nvm', 'distro', 'backend location', '后端位置', '发行版', 'Windows', 'ssh', 'server', 'remote', '服务器', '远程', 'systemd', 'autostart', '开机', t('BackendAutostart.label'), t('BackendLocation.local'), t('BackendLocation.addServer')],
  Icon: LaptopIcon,
  Body: BackendLocationSettings
}))

const MOBILE_SECTION: Section = localized(() => ({
  id: 'mobile',
  place: 'host',
  group: t('SettingsPage.integrations'),
  title: t('MobileSettings.title'),
  description: t('MobileSettings.description'),
  descriptionThere: (host) => t('MobileSettings.descriptionThere', { host }),
  keywords: ['微信', 'WeChat', 'iLink', 'phone', 'mobile', 'android', '鸿蒙', 'HarmonyOS', 'iPhone', 'Tailscale', 'WireGuard', 'Wi-Fi', 'ntfy', '手机', '配对', '二维码', '推送', '中转', '服务器', t('MobileSettings.addPhone'), t('MobileSettings.push'), t('MobileSettings.port'), t('MobileSettings.ways'), t('MobileSettings.extraHosts')],
  Icon: PhoneIcon,
  Body: MobileSettings,
  grouped: true
}))

// On a core that serves the interface to browsers: who may sign in, or in a browser, its own sign-in.
const WEB_ACCESS_SECTION: Section = localized(() => ({
  id: 'web-access',
  place: 'host',
  group: t('SettingsPage.integrations'),
  title: t('WebAccess.title'),
  description: t('WebAccess.description'),
  descriptionThere: (host) => t('WebAccess.descriptionThere', { host }),
  keywords: ['web', 'browser', 'remote', 'https', 'Tailscale', 'SSH', 'Caddy', 'nginx', 'proxy', '网页', '浏览器', '远程', '反向代理', '登录', t('WebAccess.origins'), t('WebAccess.createLink'), t('WebAccess.browsers')],
  Icon: GlobeIcon,
  Body: WebAccessSettings,
  grouped: true
}))

const PLUGINS_SECTION: Section = localized(() => ({
  id: 'plugins',
  place: 'host',
  group: t('SettingsPage.integrations'),
  title: t('SettingsPage.plugins'),
  description: t('SettingsPage.taskSourcePluginsConfigureSignInAndFilters'),
  keywords: [t('SettingsPage.plugins'), t('SettingsPage.install'), t('SettingsPage.update'), t('PluginSettings.uninstall'), 'GitHub', 'Jira', 'Linear', '禅道', 'ZenTao', 'ZIP'],
  Icon: PuzzleIcon,
  Body: PluginSettings,
  grouped: true
}))

// Every task source on one page after 插件, a row each; a source's own id opens its row.
function sourcesSection(sources: readonly SourceDescriptor[], away: boolean): Section[] {
  if (sources.length === 0 && !away) return []
  return [{
    id: SOURCES_SECTION,
    place: 'host',
    group: t('SettingsPage.integrations'),
    title: t('SettingsPage.taskSources'),
    description: t('SettingsPage.taskSourcesDescription'),
    keywords: ['token', t('SettingsPage.signIn'), t('InboxEntry.inbox_1125'), 'issue', 'bug', 'source', t('SettingsPage.integrations')],
    Icon: InboxIcon,
    Body: SourceSettingsList,
    grouped: true,
    rows: sources.map((source) => ({
      id: settingsSectionOf(source.provider),
      title: source.name,
      keywords: sourceSearchTerms(source),
      Body: SourceSettingsList,
      grouped: true
    }))
  }]
}

const descriptionAt = (panel: SettingsPanel | undefined, { place, host }: HostPlace) => (place === 'there' ? panel?.descriptionThere?.(host) : undefined) ?? panel?.description

export function SettingsPage() {
  const at = useHostPlace()
  useOccludesBrowser()
  const language = useLocale((state) => state.language)
  const sidebarWidth = usePreferences((p) => p.sidebarWidth)
  const content = useRef<HTMLElement>(null)
  const sources = useCore((s) => s.sources)
  const host = useHostKey()
  const several = useChoosesHost()
  const another = useAnotherChosen()
  const away = useHostAway() !== null
  // One out of reach cannot say which of its settings it has: all are listed, for it to be looked for.
  const has = (supported: boolean) => supported || away
  const plugins = has(useCore((s) => s.rpc?.features.includes('plugins') ?? false))
  const browser = has(useBrowserSupported())
  const phones = has(useMobileSupported())
  const devices = useDevicesSupported()
  const webAccess = has(useWebAccessSupported())
  const webhooks = has(useCore((s) => s.rpc?.features.includes('webhook-notices') ?? false))
  const storage = has(useAttachmentSweepSupported())
  const knowledge = has(useKnowledgeBaseSupported())
  const skills = has(useSkillsSupported())
  const mcp = has(useMcpServersSupported())
  const configTransfer = has(useConfigTransferSupported())
  const sessionImport = has(useSessionImportSupported())
  const workbenchImport = has(useWorkbenchImportSupported())
  const archive = has(useConversationArchiveSupported())
  const isolation = has(useHistoryIsolationShown())
  const modelProviders = has(useModelProvidersSupported())
  const accounts = has(useAccountsSupported())
  const agentProxy = has(useAgentProxySupported())
  const chatCommands = has(useChatCommandsSupported())
  const codingRules = has(useCodingRulesSupported())
  const wireLog = has(useWireLogSupported())
  const run = has(useRunSettingsShown())
  const permissions = has(usePermissionSettingsShown())
  const antumiTools = has(useAntumiToolsShown())
  const backendLocation = useBackendLocationShown()
  const places = useBackendLocation((state) => state.places)
  const loginItem = canManageLoginItem()
  const closeBehavior = useCloseBehaviorSupported()
  const pet = canShowPet()
  const voice = canUseVoiceBridge()
  const sections = useMemo<Section[]>(() => {
    // 更新 leads the final utility pages; 调试 sits last, after every section a user visits by choice.
    const update = SECTIONS.filter((section) => section.id === 'about')
    const support = SECTIONS.filter((section) => section.id === 'support')
    const own = SECTIONS.filter((section) => section.id !== 'about' && section.id !== 'support' && (pet || section.id !== 'pet'))
      .flatMap((section): Section[] => {
        if (section.id === 'keyboard-shortcuts') return [section, generalSection(loginItem, closeBehavior, storage)]
        if (section.id === 'projects') return [{
          ...section,
          ...(codingRules ? { tabs: [{ ...section, title: t('SettingsPage.projectList') }, CODING_RULES_PANEL] } : {}),
          ...(workbenchImport ? { action: WORKBENCH_IMPORT_PANEL } : {})
        }]
        if (section.id === 'agents') {
          const agents: Section = agentProxy ? {
            ...section,
            tabs: [{ ...section, title: t('SettingsPage.installation') }, AGENT_PROXY_PANEL]
          } : section
          const runTabs = [
            ...(run ? [RUN_PANEL] : []),
            ...(permissions ? [PERMISSIONS_PANEL] : []),
            ...(antumiTools ? [ANTUMI_TOOLS_PANEL] : [])
          ]
          const firstRunTab = runTabs[0]
          const conversationTabs: SettingsPanel[] = [
            { ...CONVERSATION_SECTION, title: t('ConversationSettings.general') }
          ]
          if (archive) conversationTabs.push({
            id: 'archived-conversations',
            place: 'host',
            title: t('ConversationSettings.archived'),
            keywords: [t('ArchivedConversationSettings.title'), t('ConversationActions.archive'), t('ChatCommandSettings.delete')],
            Body: ArchivedConversationSettings
          })
          if (isolation) conversationTabs.push({
            id: 'conversation-isolation',
            place: 'host',
            title: t('ConversationSettings.isolation'),
            description: t('ConversationSettings.isolationDescription'),
            Body: ConversationIsolationSettings
          })
          if (chatCommands) conversationTabs.push(CHAT_COMMANDS_PANEL)
          const runSection: Section[] = firstRunTab ? [{
            ...firstRunTab,
            id: 'run-permissions',
            place: 'host',
            group: t('AgentProfiles.title'),
            title: t('SettingsPage.runAndPermissions'),
            description: t('SettingsPage.runAndPermissionsDescription'),
            Icon: PulseIcon,
            tabs: runTabs
          }] : []
          return [
            agents, ...(accounts ? [ACCOUNTS_SECTION] : []), ...(modelProviders ? [MODEL_PROVIDERS_SECTION] : []),
            ...runSection,
            ...(backendLocation ? [BACKEND_LOCATION_SECTION] : []),
            { ...CONVERSATION_SECTION, tabs: conversationTabs, action: sessionImport ? SESSION_IMPORT_PANEL : undefined },
            ...(voice ? [canReadAloud() ? { ...VOICE_SECTION, tabs: [{ ...VOICE_SECTION, title: t('Voice.title'), description: t('Voice.description') }, READ_ALOUD_PANEL] } : VOICE_SECTION] : [])
          ]
        }
        return [section]
      })
    return [...own, ...(plugins ? [PLUGINS_SECTION] : []), ...sourcesSection(sources ?? [], away), ...(knowledge ? [KNOWLEDGE_SECTION] : []), ...(browser ? [BROWSER_SECTION] : []), ...(devices ? [DEVICES_SECTION] : []), ...(phones ? [MOBILE_SECTION] : []), ...(webAccess ? [WEB_ACCESS_SECTION] : []), ...(skills ? [SKILLS_SECTION] : []), ...(mcp ? [MCP_SECTION] : []), ...(configTransfer ? [CONFIG_TRANSFER_SECTION] : []), ...update, ...support, ...(wireLog ? [DEBUG_SECTION] : [])]
  }, [sources, browser, devices, phones, webAccess, pet, voice, storage, knowledge, skills, mcp, configTransfer, sessionImport, workbenchImport, archive, isolation, accounts, modelProviders, agentProxy, chatCommands, codingRules, wireLog, plugins, run, permissions, antumiTools, backendLocation, loginItem, closeBehavior, language, away])
  const requestedId = useWindow((state) => state.settingsSection)
  let activeId = requestedId ?? SECTIONS[0]?.id ?? ''
  if ((requestedId === 'run' && !run) || (requestedId === 'permissions' && !permissions)) activeId = 'run-permissions'
  if (requestedId === 'danmaku' || requestedId === 'webhooks') activeId = 'notifications'
  if (requestedId === WORKBUDDY_PLUGINS_TAB) activeId = 'skills'
  if (requestedId === 'startup' || requestedId === 'window-tray' || requestedId === 'storage') activeId = 'general'
  if (requestedId === 'git') activeId = 'about'
  if (requestedId === TEAM_TOOLS_LINK) activeId = 'antumi-tools'
  const [query, setQuery] = useState('')
  useEffect(() => { setQuery('') }, [requestedId])
  const needle = query.trim().toLowerCase()
  const shortcuts = usePreferences((state) => state.panelShortcuts)
  const shortcutRpc = useCore((state) => state.rpc)
  const shortcutRows = needle ? matchingShortcuts(shortcuts, shortcutRpc, needle) : null
  const shortcutMatches = shortcutRows !== null && (shortcutRows.actions.length > 0 || shortcutRows.visibleReferences.length > 0)
  const danmakuMatches = needle !== '' && matchesTerms([...DANMAKU_SEARCH_TERMS, ...DANMAKU_OWN_TERMS], needle)
  const webhookMatches = webhooks && needle !== '' && matchesTerms(webhookSearchTerms(), needle)
  const { visible, openable } = foundSections(sections,
    (section) => !needle || matches(section, needle) || searchPanel(section, needle) !== undefined
      || (section.id === 'notifications' && (danmakuMatches || webhookMatches)),
    (section) => section.id === 'keyboard-shortcuts' && shortcutMatches)
  const exact = needle ? visible.find((section) => [section, ...sectionPanels(section)]
    .some((item) => matchesTitle(item.title, needle))) : undefined
  const active = exact ?? openable.find((section) => section.id === activeId
    || sectionPanels(section).some((panel) => panel.id === activeId))
    // One this host has no such settings, where another did: its first, not this computer's.
    ?? (several && !needle ? visible.find((section) => section.place !== 'computer') : undefined) ?? openable[0]
  const panel = active && (searchPanel(active, needle)
    ?? sectionPanels(active).find((item) => item.id === activeId)
    ?? active.tabs?.[0]
    ?? active)
  const webhookSelected = webhooks && active?.id === 'notifications' && (needle ? webhookMatches : requestedId === 'webhooks')
  const danmakuSelected = !webhookSelected && active?.id === 'notifications' && (
    !hasNativeNotifications() || (needle ? danmakuMatches : requestedId === 'danmaku')
  )
  const selectedId = webhookSelected ? 'webhooks' : danmakuSelected ? 'danmaku' : panel?.id
  // A row opened by a link or a search scrolls itself into view.
  const rowSelected = requestedId === TEAM_TOOLS_LINK || (active?.rows?.some((row) => row.id === selectedId) ?? false)
  useEffect(() => { if (!rowSelected) content.current?.scrollTo({ top: 0 }) }, [selectedId])
  const select = (id: string) => {
    useWindow.setState({ settingsSection: id, settingsCodingRulesProject: null })
    setQuery('')
  }
  const tabsLabel = useId()
  const action = active?.action
  const actionOpen = action !== undefined && action.id === selectedId
  const drawn = panel && selectedId ? <panel.Body key={panel.id} selectedId={selectedId} onSelect={select} /> : null
  const place = panel?.place ?? active?.place
  const own = place === 'computer' ? <OnThisComputer>{drawn}</OnThisComputer> : drawn
  // A page that was open when its host went keeps what is typed in it for when it is back.
  const reached = useRef<string | null>(null)
  // One with this computer's settings too stays, and says so in place of the rows that cannot be read.
  const unreached = away && place === 'host'
  if (!unreached) reached.current = panel?.id ?? null
  const kept = unreached && reached.current === panel?.id
  // One being edited stays in view, and says itself that its host is away.
  const editing = useEditorOpen() && kept
  const body = !several ? own : unreached && !kept ? null : <div hidden={unreached && !editing}>{own}</div>
  const ownOnly = (section: Section) => section.place === 'computer' || (section.place === 'mixed' && needle !== '' && (
    section.id === 'notifications' ? !webhookMatches && !matchesTerms([section.title, ...DANMAKU_SEARCH_TERMS], needle) : matchesOwnOnly(section, needle)))
  const [footerVersion, setFooterVersion] = useState(packageJson.version)
  useEffect(() => {
    void appVersion().then((running) => { if (running) setFooterVersion(running) })
  }, [])

  const item = (section: Section) => (
    <button
      key={section.id}
      type="button"
      className="settings-nav-item"
      aria-current={section.id === active?.id ? 'page' : undefined}
      onClick={() => select(section.id === 'notifications' && webhookMatches ? 'webhooks' : section.id === 'notifications' && danmakuMatches ? 'danmaku' : searchPanel(section, needle)?.id ?? section.id)}
    >
      <section.Icon />
      {section.title}
      <SettingsUpdateCount section={section.id} />
      {another && ownOnly(section) && <ThisComputerMark />}
    </button>
  )

  return (
    <div className="settings">
      <aside className="settings-nav" aria-label={t('SettingsPage.settingsCategories')} style={{ '--sidebar-width': `${sidebarWidth}px` }}>
        <div className="settings-nav-top">
          <h1>{t('StatusBar.settings')}</h1>
          <button type="button" className="settings-back" onClick={() => setSettingsOpen(false)}>{tr('SettingsPage.back', { value1: <ArrowLeftIcon /> })}</button>
        </div>
        <div className="settings-search">
          <SearchIcon />
          <input
            className="input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('SettingsPage.searchSettings')}
            aria-label={t('SettingsPage.searchSettings')}
          />
        </div>
        {several && (
          <div className="settings-place">
            <span>{t('HostChoice.viewing')}</span>
            <ConfigurationHostPicker size="field" onChoose={() => useWindow.setState({ settingsSection: selectedId ?? null, settingsCodingRulesProject: null })} />
          </div>
        )}
        <nav className="settings-groups">
          {[...new Set(visible.map((section) => section.group))].map((group) => (
            <div key={group} className="settings-group">
              <p className="settings-group-title">{group}</p>
              {visible.filter((section) => section.group === group).map(item)}
            </div>
          ))}
        </nav>
        <footer className="settings-nav-footer"><span>Antumi</span><span>v{footerVersion}</span></footer>
      </aside>

      <main className="settings-content" ref={content}>
        <div className="titlebar-drag" aria-hidden="true" />
        <div className="settings-inner" data-section={panel?.id}>
          {active ? (
            <section aria-labelledby={another ? `settings-${active.id} settings-host` : `settings-${active.id}`}>
              <header className="settings-section-header">
                <div className="settings-heading">
                  {another
                    ? <div className="hosted-title"><h2 id={`settings-${active.id}`}>{actionOpen ? panel?.title : active.title}</h2>{active.place === 'computer' ? <ThisComputerMark id="settings-host" /> : <ConfigurationHostMark id="settings-host" />}</div>
                    : <h2 id={`settings-${active.id}`}>{actionOpen ? panel?.title : active.title}</h2>}
                  {action && (
                    <button type="button" className="button" onClick={() => select(actionOpen ? active.id : action.id)}>
                      {actionOpen ? action.back : action.title}
                    </button>
                  )}
                </div>
                <p>{danmakuSelected ? t('Danmaku.description') : active?.id === 'backend-location' ? placesDescription(places) : descriptionAt(panel, at) ?? descriptionAt(active, at)}</p>
                {active.id === 'support' && <SupportHeader />}
              </header>
              {!actionOpen && active.tabs && active.tabs.length > 1 && selectedId && (
                <div className="settings-panel-tabs">
                  <span id={tabsLabel} hidden>{active.title}</span>
                  <Segmented labelId={tabsLabel} value={selectedId} options={active.tabs.map(({ id, title }) => ({ value: id, label: title }))} onChange={select} />
                </div>
              )}
              {unreached && !editing && <HostAway />}
              {panel?.grouped || !body ? body : (
                <div className="settings-card" hidden={unreached && !editing}>
                  {body}
                </div>
              )}
            </section>
          ) : (
            <div className="settings-none" role="status"><SearchIcon /><p>{tr('SettingsPage.noSettingsFoundFor', { value1: query.trim() })}</p><button type="button" className="button" onClick={() => setQuery('')}>{t('SettingsPage.clearSearch')}</button></div>
          )}
        </div>
      </main>
    </div>
  )
}
