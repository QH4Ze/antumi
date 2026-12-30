import { useState } from 'react'
import { agentReadiness } from '@antumi/protocol'
import { agentReadinessText } from '../agent-readiness-text'
import { refreshEnvironment, useCore, useHostKey } from '../core-store'
import { useHostPlace } from '../host-place'
import { useHostPreferences } from '../host-preferences'
import { t } from '../i18n'
import { agentLabel } from '../labels'
import { usePreferences } from '../preferences'
import { useProviderProbes } from '../provider-probes'
import { updateSetup } from '../setup-controller'
import { preferredSetupAgent } from '../setup-progress'
import { setSettingsOpen, useWindow } from '../window-store'
import { RowHostMark } from './HostMark'
import { PetSpeech } from './PetSpeech'
import './setup-guide.css'

// In settings opened from the first-run page: how the agent stands now, and the way back.
export function SetupGuide() {
  const at = useHostPlace()
  const host = useHostKey()
  const progress = usePreferences((state) => state.setup)
  const settingsOpen = useWindow((state) => state.settingsOpen)
  const connected = useCore((state) => state.connection === 'connected')
  const environment = useCore((state) => state.environment)
  const providers = useCore((state) => state.modelProviders)
  const disabled = useHostPreferences((state) => state.disabledAgents)
  const probes = useProviderProbes((state) => state.probes)
  const [refreshing, setRefreshing] = useState(false)
  if (progress.status !== 'active' || !settingsOpen) return null
  const agent = progress.agent ?? preferredSetupAgent({ environment, disabled, providers, probes, bring: 'none' })
  const text = !connected ? t('SetupGuide.disconnected') : !environment ? t('SetupGuide.waiting')
    : agent ? `${agentLabel(agent)} · ${agentReadinessText(agentReadiness(agent, environment, disabled, providers, probes), agent, at)}` : t('SetupGuide.noSupportedAgent')
  const refresh = async () => {
    setRefreshing(true)
    try { await refreshEnvironment(host) } finally { setRefreshing(false) }
  }
  return (
    <aside className="setup-guide" aria-label={t('SetupGuide.title')} data-pet-avoid>
      <div className="setup-guide-inner">
        <div className="setup-guide-speech">
          <PetSpeech text={<span className="setup-guide-heading"><span role="status">{text}</span><RowHostMark /></span>} dismiss={() => updateSetup({ status: 'paused' })}>
            <div className="setup-guide-actions">
              <button type="button" className="button" onClick={() => setSettingsOpen(false)}>{t('SetupGuide.back')}</button>
              <button type="button" className="button ghost" disabled={refreshing || !connected} onClick={() => void refresh()}>{t(refreshing ? 'SetupGuide.checking' : 'SetupGuide.refresh')}</button>
            </div>
          </PetSpeech>
        </div>
      </div>
    </aside>
  )
}
