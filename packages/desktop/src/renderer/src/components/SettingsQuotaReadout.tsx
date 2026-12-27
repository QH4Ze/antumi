import { quotaVerdict, usageLevel, usagePresentable, usageWindowKey, type QuotaReading } from '@antumi/protocol'
import { t } from '../i18n'
import { ACCOUNT_UNCONFIRMED } from '../plugin-quotas'
import { usePreferences } from '../preferences'
import { percentText, resetText, sharedWindowModel, shownPercent, subscriptionText, useNow, walletText, windowLabel } from '../usage-format'

// An agent's reading, a provider's plan or a plugin's quota. authExpired: what a refused credential reads as, where
// signing in again is not the fix (a provider's key).
export function SettingsQuotaReadout({ usage, authExpired }: { usage: (QuotaReading & { error: string | null }) | undefined; authExpired?: string }) {
  const display = usePreferences((s) => s.usageDisplay)
  const now = useNow(60_000)
  if (!usage) return <span className="settings-quota-note">{t('AgentAccounts.noUsage')}</span>
  if (usage.status === 'signed-out') return <span className="settings-quota-note">{t('InstalledAgentsSettings.notSignedIn')}</span>
  const stale = quotaVerdict(usage, now).stale
  const general = usage.windows.filter((window) => window.model === null)
  const windows = general.length ? general : usage.windows
  const omitModel = sharedWindowModel(windows)
  // A wallet and a subscription stand beside the windows, not in place of them: either can be the
  // only thing the service reports.
  const wallet = usage.wallet
  const subscription = usage.subscription
  return (
    <div className="settings-quota-readout">
      {wallet && (
        <div className="settings-quota-fact">
          <span>{t('AgentAccounts.wallet')}</span>
          <span className="settings-quota-value">{walletText(wallet)}</span>
        </div>
      )}
      {subscription && (
        <div className="settings-quota-fact">
          <span>{t('AgentAccounts.subscription')}</span>
          <span className="settings-quota-value">{subscriptionText(subscription)}</span>
        </div>
      )}
      {windows.map((window) => {
        const valueLabel = display === 'remaining' ? percentText(window, display) : t('AgentQuota.used', { used: Math.round(window.usedPercent) })
        const resetting = window.resetsAt !== null && window.resetsAt <= now
        return (
          <div className="settings-quota-window" key={usageWindowKey(window)} data-level={usageLevel(window.usedPercent)}>
            <span>{windowLabel(window, omitModel)}</span>
            {resetting ? <span className="settings-quota-note">{t('UsageBar.resettingSoon')}</span> : <>
              <meter min={0} max={100} value={shownPercent(window, display)} aria-label={`${windowLabel(window, omitModel)} ${valueLabel}`} />
              <span className="settings-quota-value">{valueLabel}</span>
            </>}
            {!resetting && window.resetsAt !== null && <span className="settings-quota-reset">{resetText(window, now)}</span>}
          </div>
        )
      })}
      {usage.status === 'error' ? <span className="settings-quota-note" data-problem>{usage.error === 'auth-expired' ? authExpired ?? t('SettingsPage.quotaAuthExpired') : usage.error === 'no-subscription' ? t('SettingsPage.quotaNoSubscription') : usage.error === ACCOUNT_UNCONFIRMED ? t('UsageBar.accountUnconfirmed') : t('SettingsPage.quotaRefreshFailed')}</span>
        : stale ? <span className="settings-quota-note">{t('AgentQuota.mayBeOutdated')}</span>
          : usagePresentable(usage) ? null : <span className="settings-quota-note">{t('AgentAccounts.noUsage')}</span>}
    </div>
  )
}
