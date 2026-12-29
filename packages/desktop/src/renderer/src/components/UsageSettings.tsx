import { useId, useState } from 'react'
import { AGENT_KINDS, type AgentKind, type ModelProvider, type ProviderPlanUsage } from '@antumi/protocol'
import { t } from '../i18n'
import { refreshUsage, setChatSettings, useAccountsSupported, useCore, useHostKey } from '../core-store'
import { setSettingsOpen } from '../window-store'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { setPreference, usePreferences } from '../preferences'
import { agentLabel } from '../labels'
import { shownPluginQuotas, usePluginQuotas, type ShownPluginQuota } from '../plugin-quotas'
import { Segmented, SettingsGroup, SettingsRow, Toggle } from './SettingsControls'
import { UsageAutomationSettings } from './UsageAutomationSettings'
import { ChosenComputersRows } from './HostAway'
import { ThisComputersRows } from './ThisComputersRows'
import { SettingsQuotaReadout } from './SettingsQuotaReadout'
import { ChatPicker } from './ChatPicker'
import { SettingsEmptyState } from './SettingsEmptyState'
import { AgentIcon, GaugeIcon, RefreshIcon, SlidersIcon } from './icons'
import { PluginCheckinRow, useQuotaCheckin } from './PluginCheckinRow'
import { PluginIconMark } from './PluginIconMark'
import { ProviderMark } from './ProviderMark'

const READS = ['auto', 'hourly', 'manual'] as const

// How often core asks for the agent's quota; nothing where the core is from before the choice.
function QuotaReadsPicker({ agent }: { agent: AgentKind }) {
  const host = useHostKey()
  const all = useCore((s) => s.chatSettings?.quotaReads)
  if (!all) return null
  return <ChatPicker size="large" placement="below" align="end" placeholder="" label={t('SettingsPage.quotaReads', { agent: agentLabel(agent) })} value={all[agent] ?? 'auto'}
    options={READS.map((value) => ({ value, label: t(`SettingsPage.quotaReadsOption.${value}`), description: t(`SettingsPage.quotaReadsHint.${value}`) }))}
    onChange={(next) => { const reads = READS.find((each) => each === next); if (reads) void setChatSettings(host, { quotaReads: { [agent]: reads } }) }} />
}

function QuotaAgentRow({ agent, disabled }: { agent: AgentKind; disabled: boolean }) {
  const host = useHostKey()
  const labelId = useId()
  const usage = useCore((s) => s.usage?.[agent])
  const hidden = useHostPreferences((s) => s.hiddenUsageAgents)
  const manual = useCore((s) => s.chatSettings?.quotaReads?.[agent] === 'manual')
  return (
    <div className="quota-agent-row">
      <div className="quota-agent-identity"><AgentIcon agent={agent} /><div><span id={labelId}>{agentLabel(agent)}</span>{usage?.plan && <span className="settings-quota-note">{usage.plan}</span>}</div></div>
      {!usage && manual ? <span className="settings-quota-note">{t('SettingsPage.quotaNotRead')}</span> : <SettingsQuotaReadout usage={usage} />}
      <QuotaReadsPicker agent={agent} />
      <Toggle labelId={labelId} checked={!hidden.includes(agent)} disabled={disabled} onChange={(next) => {
        const current = useHostPreferences.of(host).getState().hiddenUsageAgents
        setHostPreference(host, 'hiddenUsageAgents', next ? current.filter((entry) => entry !== agent) : [...current.filter((entry) => entry !== agent), agent])
      }} />
    </div>
  )
}

// A provider's coding plan, read with the key saved under 模型服务商.
function QuotaProviderRow({ provider, usage, disabled }: { provider: ModelProvider; usage: ProviderPlanUsage; disabled: boolean }) {
  const host = useHostKey()
  const labelId = useId()
  const hidden = useHostPreferences((s) => s.hiddenUsageProviders)
  return (
    <div className="quota-agent-row">
      <div className="quota-agent-identity"><ProviderMark preset={provider.preset} /><div><span id={labelId}>{provider.name}</span>{usage.plan && <span className="settings-quota-note">{usage.plan}</span>}</div></div>
      <SettingsQuotaReadout usage={usage} authExpired={t('SettingsPage.quotaKeyRejected')} />
      <Toggle labelId={labelId} checked={!hidden.includes(provider.id)} disabled={disabled} onChange={(next) => {
        const current = useHostPreferences.of(host).getState().hiddenUsageProviders
        setHostPreference(host, 'hiddenUsageProviders', next ? current.filter((entry) => entry !== provider.id) : [...current.filter((entry) => entry !== provider.id), provider.id])
      }} />
    </div>
  )
}

// A quota a plugin reads, with the plugin it comes from.
function QuotaPluginRow({ quota, disabled }: { quota: ShownPluginQuota; disabled: boolean }) {
  const host = useHostKey()
  const { key, name, icon, pluginName, usage } = quota
  const checkin = useQuotaCheckin(quota)
  const labelId = useId()
  const hidden = useHostPreferences((s) => s.hiddenUsagePluginQuotas)
  return (
    <div className="quota-agent-row">
      <div className="quota-agent-identity"><span className="provider-mark"><PluginIconMark icon={icon} /></span><div><span id={labelId}>{name}</span>{usage.plan && <span className="settings-quota-note">{usage.plan}</span>}<span className="settings-quota-note">{t('PluginOriginPill.fromPlugin', { name: pluginName })}</span></div></div>
      <SettingsQuotaReadout usage={usage} />
      <Toggle labelId={labelId} checked={!hidden.includes(key)} disabled={disabled} onChange={(next) => {
        const others = useHostPreferences.of(host).getState().hiddenUsagePluginQuotas.filter((entry) => entry !== key)
        setHostPreference(host, 'hiddenUsagePluginQuotas', next ? others : [...others, key])
      }} />
      {/* What it shows in the status bar has no say in whether it can be used here. */}
      {checkin && <PluginCheckinRow quota={quota} checkin={checkin} place="settings" />}
    </div>
  )
}

export function UsageSettings() {
  const host = useHostKey()
  const showUsage = usePreferences((s) => s.showUsage)
  const usage = useCore((s) => s.usage)
  const connected = useCore((s) => s.connection === 'connected')
  const accountsSupported = useAccountsSupported()
  const automation = useCore((s) => s.rpc?.features.includes('usage-analytics') ?? false)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => { setRefreshing(true); try { await refreshUsage(host) } finally { setRefreshing(false) } }
  const disabled = useHostPreferences((s) => s.disabledAgents)
  // One read only by hand has no reading after a restart, and is still here to refresh or set back.
  const reads = useCore((s) => s.chatSettings?.quotaReads)
  const agents = AGENT_KINDS.filter((agent) => (usage?.[agent] !== undefined || reads?.[agent] === 'manual') && !disabled.includes(agent))
  const providers = useCore((s) => s.modelProviders)
  const plans = providers.flatMap((provider) => (provider.planUsage ? [{ provider, plan: provider.planUsage }] : []))
  const readings = usePluginQuotas((s) => s.quotas)
  const quotas = shownPluginQuotas(readings, useCore((s) => s.plugins))
  const display = usePreferences((s) => s.usageDisplay)
  const advice = usePreferences((s) => s.quotaAdvice)
  const announcements = useCore((s) => s.chatSettings?.resetAnnouncements)
  return (
    <div className="quota-settings">
      <ThisComputersRows>
      <SettingsGroup title={t('SettingsPage.quotaDisplay')} icon={<SlidersIcon />}>
      <SettingsRow
        label={t('SettingsPage.showUsageQuotaInStatusBar')}
        description={t('SettingsPage.subscriptionQuotaWindowsForEachAgentSuchAs')}
        control={(labelId) => (
          <Toggle labelId={labelId} checked={showUsage} onChange={(next) => setPreference('showUsage', next)} />
        )}
      />
      <SettingsRow
        label={t('SettingsPage.percentageDisplay')}
        description={t('SettingsPage.changesTheDisplayedNumberOnlyLowQuotaWarning')}
        control={(labelId) => (
          <Segmented
            labelId={labelId}
            value={display}
            onChange={(next) => setPreference('usageDisplay', next)}
            options={[
              { value: 'used', label: t('SettingsPage.used') },
              { value: 'remaining', label: t('SettingsPage.remaining') }
            ]}
          />
        )}
      />
      </SettingsGroup>
      </ThisComputersRows>
      <ChosenComputersRows>
      <section className="quota-agent-section" aria-labelledby="quota-agent-heading">
        <div className="settings-section-toolbar">
          <div><h3 id="quota-agent-heading"><GaugeIcon />{t('SettingsPage.quotaAgents')}</h3><p>{showUsage ? t('SettingsPage.quotaAgentsHint') : t('SettingsPage.quotaBarHidden')}{reads && ` ${t('SettingsPage.quotaReadsNote')}`}</p></div>
          <button type="button" className="button ghost" disabled={!connected || refreshing} onClick={() => void refresh()}><RefreshIcon />{refreshing ? t('UsageBar.refreshing') : t('UsageBar.refreshNow')}</button>
        </div>
        {agents.length || plans.length || quotas.length ? (
          <div className="quota-agent-list settings-card">
            {agents.map((agent) => <QuotaAgentRow key={agent} agent={agent} disabled={!showUsage} />)}
            {plans.map(({ provider, plan }) => <QuotaProviderRow key={provider.id} provider={provider} usage={plan} disabled={!showUsage} />)}
            {quotas.map((quota) => <QuotaPluginRow key={quota.key} quota={quota} disabled={!showUsage} />)}
          </div>
        ) :
          <SettingsEmptyState icon={<GaugeIcon />} title={t('AgentAccounts.noUsage')} actions={accountsSupported ? <button type="button" className="button" onClick={() => setSettingsOpen(true, 'accounts')}>{t('AgentAccounts.manage')}</button> : undefined}>{connected ? t('SettingsPage.quotaEmptyHint') : t('ChatCommandSettings.connectToAntumiCoreToView')}</SettingsEmptyState>}
      </section>
      </ChosenComputersRows>
      <details className="settings-card settings-disclosure">
        <summary>{t('SettingsPage.quotaAdviceAndAlerts')}</summary>
      <ThisComputersRows>
      <SettingsRow
        label={t('SettingsPage.quotaAdviceAndAlerts')}
        description={t('SettingsPage.estimateUsagePaceAgainstResetTimesShowAdvice')}
        control={(labelId) => (
          <Toggle labelId={labelId} checked={advice} onChange={(next) => setPreference('quotaAdvice', next)} />
        )}
      />
      </ThisComputersRows>
      <ChosenComputersRows quiet>
      {announcements !== undefined && (
        <SettingsRow
          label={t('SettingsPage.showServiceWideResetAnnouncements')}
          description={t('SettingsPage.showUpcomingAndRecentResetsWhenServicesSuch')}
          control={(labelId) => (
            <Toggle labelId={labelId} checked={announcements} onChange={(next) => void setChatSettings(host, { resetAnnouncements: next })} />
          )}
        />
      )}
      </ChosenComputersRows>
      </details>
      <ChosenComputersRows quiet>
        {automation && <details className="settings-card settings-disclosure"><summary>{t('UsageAnalytics.automation')}</summary><UsageAutomationSettings embedded /></details>}
      </ChosenComputersRows>
    </div>
  )
}

