import { SupportActions } from './ContactAuthor'
import { useState } from 'react'
import { agentsUsingCli, type AgentKind, type PluginInfo } from '@antumi/protocol'
import { receivePlugins, upgradeAgentCli, useCore, useHostKey } from '../core-store'
import { openHostSettings } from '../front-host'
import { cliErrorText, cliStatusText } from '../agent-cli-text'
import { agentLabel } from '../labels'
import { t } from '../i18n'
import { cliUpdates, checkMaintenanceUpdates, ignoreAgentUpdate, useMaintenanceUpdates } from '../maintenance-updates'
import { useHostPreferences } from '../host-preferences'
import { checkForUpdate, skipUpdate, useUpdate, updateOffered } from '../update-state'
import { pluginName } from '../plugin-name'
import { hostLabel, useHostOf } from '../backend-location-labels'
import { Popover } from './Popover'
import { publishedText, UpdateActions } from './UpdateNotice'
import { ChatMarkdown } from './ChatMarkdown'
import { AgentIcon, ArrowUpIcon, CheckIcon, ChevronRightIcon, GearIcon, RefreshIcon } from './icons'
import { PluginIconMark } from './PluginIconMark'
import appIcon from '../assets/antumi-icon-96.png'
import { updateAfterReview } from './PluginAccessConfirm'
import { coreOf } from '../hosts'

function Versions({ current, latest }: { current: string | null; latest?: string | null }) {
  return <div className="maintenance-versions">
    {current && <span>{current}</span>}
    {current && latest && <span>→</span>}
    {latest && <strong>{latest}</strong>}
  </div>
}

export function UpdatesButton() {
  const host = useHostKey()
  const state = useUpdate((s) => s.state)
  const rpc = useCore((s) => s.rpc)
  const plugins = useCore((s) => s.plugins)
  const statuses = useCore((s) => s.agentCli)
  const conversations = useCore((s) => s.conversations)
  const place = useHostOf(host)
  const ignored = useHostPreferences((s) => s.ignoredAgentUpdates)
  const checking = useMaintenanceUpdates((s) => s.checking)
  const checkError = useMaintenanceUpdates((s) => s.error)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pluginUpdates = plugins?.filter((plugin) => plugin.update?.availability === 'available') ?? []
  const agentUpdates = [...cliUpdates(statuses, ignored).values()]
  const appUpdate = updateOffered(state)
  const count = Number(appUpdate) + pluginUpdates.length + agentUpdates.length
  const details = (section: string) => { setOpen(false); openHostSettings(host, section) }
  const backendLabel = place ? hostLabel(place) : t('BackendLocation.local')
  const updateAgent = async (agent: AgentKind) => {
    if (pending) return
    setPending(`agent:${agent}`)
    try { await upgradeAgentCli(host, agent) } finally { setPending(null) }
  }
  const updatePlugin = async (plugin: PluginInfo) => {
    if (!rpc || pending) return
    setPending(plugin.id)
    setError(null)
    try {
      // As the settings row does: what it adds is shown and approved, and nothing else installed.
      if (!await updateAfterReview(rpc, plugin)) return
      const next = await rpc.call('plugins.list', {})
      if (coreOf(host).getState().rpc === rpc) receivePlugins(host, next)
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setPending(null) }
  }
  if (count === 0 && !open) return null
  const isChecking = checking || state?.status === 'checking'
  const checkLabel = isChecking ? t('AppUpdate.checking') : t('AppUpdate.checkNow')
  const appBusy = state?.status === 'downloading' || state?.status === 'installing'
  const label = appBusy ? state.status === 'downloading' ? t('AppUpdate.downloading', { percent: Math.round((state.progress ?? 0) * 100) }) : t('AppUpdate.installing') : t('Updates.availableCount', { count })
  return <span className="menu-anchor statusbar-update-anchor maintenance-anchor">
    <button type="button" className="tool-button statusbar-update" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ArrowUpIcon /><span>{label}</span>
    </button>
    {open && <Popover label={t('Updates.title')} onClose={() => setOpen(false)}>
      <div className="update-card maintenance-card">
        <header className="maintenance-toolbar">
          <span className="update-title">{t('Updates.title')}{count > 0 && <span className="maintenance-count">{count}</span>}</span>
          <button className="button ghost maintenance-check" title={checkLabel} aria-label={checkLabel} disabled={isChecking} onClick={() => { checkForUpdate(); void checkMaintenanceUpdates(host, true) }}>
            <RefreshIcon /><span>{checkLabel}</span>
          </button>
          <button className="button ghost" title={t('Updates.settings')} aria-label={t('Updates.settings')} onClick={() => details('about')}><GearIcon /></button>
        </header>
        {checkError && <p className="update-error" role="status">{t('Updates.checkFailed')} · {checkError}</p>}
        {error && <p className="update-error" role="alert">{error}<SupportActions error={error} /></p>}
        {count === 0 && <p className="maintenance-empty"><CheckIcon />{t('Updates.none')}</p>}
        {appUpdate && state?.latest && <section className="maintenance-group">
          <div className="maintenance-row">
            <img src={appIcon} width={36} height={36} alt="" />
            <div className="maintenance-info"><strong>Antumi</strong><Versions current={state.current} latest={state.latest.version} /></div>
            <span className="update-hint">{publishedText(state.latest)}</span>
          </div>
          {state.latest.notes && <div className="update-notes"><ChatMarkdown text={state.latest.notes} highlight={false} /></div>}
          <UpdateActions state={state} onSkip={() => skipUpdate(state.latest?.version ?? null)} />
        </section>}
        {pluginUpdates.length > 0 && <section className="maintenance-group">
          <div className="maintenance-heading"><strong>{t('SettingsPage.plugins')}</strong><button className="button ghost" onClick={() => details('plugins')}>{t('InstalledAgentsSettings.details')}<ChevronRightIcon /></button></div>
          {pluginUpdates.map((plugin) => <div className="maintenance-row" key={plugin.id}>
            <span className="maintenance-icon"><PluginIconMark icon={plugin.icon} /></span>
            <div className="maintenance-info"><strong>{pluginName(plugin)}</strong><Versions current={plugin.version} latest={plugin.update?.latestVersion} /></div>
            <button className="button" disabled={pending !== null || !rpc} onClick={() => void updatePlugin(plugin)}>{pending === plugin.id ? t('PluginSettings.checkingAndUpdating') : t('SettingsPage.update')}</button>
          </div>)}
        </section>}
        {agentUpdates.length > 0 && <section className="maintenance-group">
          <div className="maintenance-heading"><strong>Agent</strong><span className="update-hint">{backendLabel}</span><button className="button ghost" onClick={() => details('agents')}>{t('InstalledAgentsSettings.details')}<ChevronRightIcon /></button></div>
          <p className="update-hint">{t('Updates.backendAgents')}</p>
          {agentUpdates.map((status) => {
            const agents = agentsUsingCli(status.agent)
            const version = status.latestVersion
            const running = status.phase === 'starting' || status.phase === 'running'
            const inUse = status.blockers.length > 0 || Object.values(conversations).some((conversation) => agents.includes(conversation.agent) && conversation.sessionId !== null)
            return <div className="maintenance-row" key={status.agent}>
              <span className="maintenance-icon"><AgentIcon agent={status.agent} /></span>
              <div className="maintenance-info">
                <strong>{agents.map(agentLabel).join(' / ')}</strong>
                <Versions current={status.currentVersion} latest={version} />
                {(running || inUse) && <p className="update-hint" data-busy={running || undefined}>{running ? cliStatusText(status) : t('Updates.agentInUse')}</p>}
                {status.error && <p className="update-error">{cliErrorText(status.error)}</p>}
              </div>
              <div className="update-actions">
                {!running && version && <button type="button" className="button ghost" onClick={() => ignoreAgentUpdate(host, status.agent, version)}>{t('Updates.ignoreAgentVersion')}</button>}
                {status.canUpgrade ? <button className="button" disabled={pending !== null || running || inUse || status.phase === 'checking' || !rpc} onClick={() => void updateAgent(status.agent)}>{t('agentCli.upgrade')}</button> : <button className="button" onClick={() => details('agents')}>{t('Updates.upgradeInstructions')}</button>}
              </div>
            </div>
          })}
        </section>}
      </div>
    </Popover>}
  </span>
}
