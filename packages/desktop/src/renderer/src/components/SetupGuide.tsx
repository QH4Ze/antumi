import { useState } from 'react'
import { AGENT_KINDS, agentDescriptor, agentReadiness, agentSetupIdentity, isAgentKind } from '@antumi/protocol'
import { agentReadinessText } from '../agent-readiness-text'
import { refreshEnvironment, useCore, useHostKey } from '../core-store'
import { useWindow } from '../window-store'
import { openHostSettings } from '../front-host'
import { getLocale, t, useLocale } from '../i18n'
import { agentLabel, sourceProblemText } from '../labels'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { usePreferences } from '../preferences'
import { useProviderProbes } from '../provider-probes'
import { useReducedMotion } from '../reduced-motion'
import { updateSetup } from '../setup-controller'
import { startFeatureTour, useFeatureTour } from '../feature-tour-controller'
import { configuredSources, preferredSetupAgent, setupPosition, setupStep, type SetupStep } from '../setup-progress'
import { closeBringOutcome, declineBringOver, useBringOver, useBringSources } from '../bring-over-controller'
import { BringOverButton, BringOverList, BringOverOutcome, bringOutcomeTitle } from './BringOver'
import { ChatPicker } from './ChatPicker'
import { PetSpeech } from './PetSpeech'
import { usePetSkin } from './PetSprite'
import { settingsSectionOf } from '../source-settings-route'
import { canShowPet } from '../desktop-bridge'
import { useHostPlace } from '../host-place'
import { RowHostMark } from './HostMark'
import { AgentIcon } from './icons'
import './setup-guide.css'

export function SetupGuide() {
  const at = useHostPlace()
  const host = useHostKey()
  useLocale((state) => state.language)
  const progress = usePreferences((state) => state.setup)
  const disabled = useHostPreferences((state) => state.disabledAgents)
  const petMode = usePreferences((state) => state.petMode)
  const petLevel = usePreferences((state) => state.petLevel)
  const petStyle = usePreferences((state) => state.petStyle)
  const petHidden = !canShowPet() || petMode === 'off' || petLevel === 'off'
  const environment = useCore((state) => state.environment)
  const providers = useCore((state) => state.modelProviders)
  const sources = useCore((state) => state.sources)
  const inboxes = useCore((state) => state.inboxes)
  const connected = useCore((state) => state.connection === 'connected')
  const loginOpen = useCore((state) => state.login !== null)
  const taskLaunchId = useWindow((state) => state.taskLaunchId)
  const newTaskOpen = useWindow((state) => state.newTaskOpen)
  const settingsOpen = useWindow((state) => state.settingsOpen)
  const readingGuide = useWindow((state) => state.guideOpen && state.overviewOpen && !state.settingsOpen && !state.marketOpen)
  // The tour shows the interface around; the guide's card would talk over it.
  const touring = useFeatureTour((state) => state.step !== null)
  const features = useCore((state) => state.rpc?.features)
  const probes = useProviderProbes((state) => state.probes)
  const reduced = useReducedMotion()
  const skin = usePetSkin(petStyle, 80, petHidden || progress.status !== 'active' || readingGuide)
  const [refreshing, setRefreshing] = useState(false)
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [shown, setShown] = useState<ReadonlySet<SetupStep>>(new Set())
  const inConversation = useWindow((state) => state.section === 'conversations' && state.selectedConversationId !== null && !state.overviewOpen && !state.settingsOpen && !state.marketOpen)
  // Looked for from the start, so it is there by the time the agent is.
  const bringable = useBringSources(progress.status === 'active')
  const { running: bringing, outcome } = useBringOver()

  // Gone through again from the help menu, it counts its steps anew.
  if (progress.status === 'complete' && shown.size > 0) setShown(new Set())
  if (progress.status !== 'active' || readingGuide || touring) return null
  const situation = { environment, disabled, providers, sources, probes, bring: outcome ? 'brought' as const : bringable === null ? 'finding' as const : bringable.length > 0 ? 'offered' as const : 'none' as const }
  const agent = progress.agent ?? preferredSetupAgent(situation)
  const readiness = agent ? agentReadiness(agent, environment, disabled, providers, probes) : null
  const step = connected ? setupStep(progress, situation) : 'waiting'
  // Looking for earlier work is no step yet: there may be none.
  if (step !== 'waiting' && (step !== 'bring' || bringable) && !shown.has(step)) setShown(new Set([...shown, step]))
  const settling = step === 'sources' || step === 'done'
  const position = setupPosition(step, shown)
  // Gone on with a conversation: what is left to ask steps back to one line, off its composer.
  const aside = inConversation && (step === 'done' || (step === 'sources' && progress.sourceChoice === 'pending'))
  const descriptor = agent ? agentDescriptor(agent, getLocale()) : null
  const canProvide = Boolean(descriptor?.capabilities.modelProviders.length && features?.includes('model-providers'))
  const configured = configuredSources(sources ?? [])
  const source = sources?.find((entry) => entry.provider === sourceId) ?? sources?.[0]
  const pause = () => updateSetup({ status: 'paused' })
  const goAgents = () => openHostSettings(host, 'agents')
  const goProviders = () => openHostSettings(host, 'model-providers')
  const canConfigureSource = Boolean(source || features?.includes('plugins'))
  const goSources = () => { if (canConfigureSource) openHostSettings(host, source ? settingsSectionOf(source.provider) : 'plugins') }
  const providerFirst = canProvide && (readiness?.state === 'needs-provider' || readiness?.state === 'provider-failed' || (readiness?.state === 'unknown-auth' && descriptor?.setup === 'provider'))
  const openAgentFix = providerFirst ? goProviders : goAgents
  const primaryClass = settingsOpen || aside ? 'button' : 'button primary'
  const confirm = () => { if (agent) updateSetup({ confirmed: agentSetupIdentity(agent, environment) }) }
  const refresh = async () => {
    setRefreshing(true)
    try { await refreshEnvironment(host) } finally { setRefreshing(false) }
  }
  const provider = readiness?.state === 'ready' && readiness.via === 'provider' ? readiness.provider : null
  const probe = provider && probes[provider.id]?.revision === provider.revision ? probes[provider.id]?.result : null
  const problem = Object.values(inboxes).find((inbox) => inbox.problem && configured.some((entry) => entry.provider === inbox.provider))?.problem
  const text = step === 'waiting' ? t(connected ? 'SetupGuide.waiting' : 'SetupGuide.disconnected')
    : step === 'agent' ? readiness ? agentReadinessText(readiness, agent ?? undefined, at) : t('SetupGuide.noSupportedAgent')
    : step === 'bring' ? t(bringable ? 'BringOver.title' : 'BringOver.finding', at)
    : step === 'result' && outcome ? bringOutcomeTitle(outcome)
    : step === 'sources' ? t(aside ? 'SetupGuide.sourceLast' : 'SetupGuide.sourceQuestion')
    : t('SetupGuide.done')

  return (
    <aside className="setup-guide" aria-label={t('SetupGuide.title')} data-pet-avoid data-aside={aside || undefined} data-blocked={loginOpen || newTaskOpen || taskLaunchId !== null || undefined}>
      <div className="setup-guide-inner">
        {!petHidden && !aside && <div className="setup-guide-pet" aria-hidden="true">{skin.render({ pose: step === 'done' ? 'review' : 'idle', walking: false, lookX: 0, lookY: 0, reduced })}</div>}
        <div className="setup-guide-speech">
          <PetSpeech text={<span className="setup-guide-heading">
              {step === 'agent' && agent && <ChatPicker
                label={t('SetupGuide.chooseAgent')} value={agent} placeholder={t('SetupGuide.chooseAgent')} placement="above"
                options={AGENT_KINDS.filter((kind) => environment?.checks.some((entry) => entry.tool === kind)).map((kind) => ({ value: kind, label: agentLabel(kind), icon: <AgentIcon agent={kind} />, description: agentReadinessText(agentReadiness(kind, environment, disabled, providers, probes), kind, at) }))}
                onChange={(value) => { if (isAgentKind(value)) updateSetup({ agent: value, confirmed: null }) }}
              />}
              <span role="status">{text}</span>
              <RowHostMark />
              {position && <span className="setup-guide-position">{t('FeatureTour.stepOf', position)}</span>}
            </span>} dismiss={pause}>
            {!aside && <div className="setup-guide-details">
              {step === 'agent' && descriptor && <p>{readiness?.state === 'missing' || readiness?.state === 'cli-missing' ? descriptor.environment.missing?.hint ?? descriptor.environment.install
                : readiness?.state === 'incompatible-version' ? descriptor.environment.outdated?.status
                : readiness?.state === 'needs-account' || readiness?.state === 'needs-provider' || readiness?.state === 'unknown-auth' || readiness?.state === 'authorize-on-use' ? descriptor.environment.signIn : null}</p>}
              {settling && readiness?.state === 'unknown-auth' && <p>{t('SetupGuide.confirmed')}</p>}
              {step === 'agent' && readiness?.state === 'provider-failed' && readiness.message && <p>{readiness.message}</p>}
              {settling && readiness?.state === 'authorize-on-use' && <p>{t('SetupGuide.deferredAuth')}</p>}
              {(step === 'agent' || settling) && provider && <p>{t('SetupGuide.providerConfigured', { name: provider.name })} {t(probe === 'running' ? 'SetupGuide.providerTesting' : probe ? probe.ok ? 'SetupGuide.providerPassed' : 'SetupGuide.providerFailed' : 'SetupGuide.providerUntested')}</p>}
              {step === 'bring' && bringable && <><p>{t('BringOver.found', at)}</p><BringOverList sources={bringable} /></>}
              {step === 'result' && outcome && <BringOverOutcome outcome={outcome} guided />}
              {step === 'sources' && progress.sourceChoice === 'pending' && <p>{t('SetupGuide.sourceHint')}</p>}
              {step === 'sources' && progress.sourceChoice === 'configure' && <>
                <p>{t('SetupGuide.sourceConfiguration')}</p>
                {(sources?.length ?? 0) > 0 && <ChatPicker label={t('SetupGuide.selectSource')} value={source?.provider ?? null} placeholder={t('SetupGuide.selectSource')}
                  options={(sources ?? []).map((entry) => ({ value: entry.provider, label: entry.name }))} onChange={setSourceId} size="large" placement="above" />}
              </>}
              {step === 'done' && configured.length > 0 && <p>{t('SetupGuide.sourceConfigured', { names: configured.map((entry) => entry.name).join(t('labels.listSeparator')) })}</p>}
              {step === 'done' && problem && <p>{t('SetupGuide.sourceProblem', { reason: sourceProblemText(problem) })}</p>}
              {step === 'done' && <p>{t('SetupGuide.tourHint')}</p>}
            </div>}
            <div className="setup-guide-actions">
              {step === 'agent' && readiness?.state === 'disabled' && agent && <button type="button" className={primaryClass} onClick={() => setHostPreference(host, 'disabledAgents', disabled.filter((entry) => entry !== agent))}>{t('SetupGuide.enable')}</button>}
              {step === 'agent' && readiness?.state !== 'disabled' && <button type="button" className={primaryClass} onClick={openAgentFix}>{t(providerFirst ? 'SetupGuide.providers' : 'SetupGuide.agents')}</button>}
              {step === 'agent' && canProvide && descriptor?.setup !== 'provider' && (readiness?.state === 'needs-account' || readiness?.state === 'unknown-auth') && <button type="button" className="button" onClick={goProviders}>{t('SetupGuide.providers')}</button>}
              {step === 'agent' && (readiness?.state === 'unknown-auth' || readiness?.state === 'authorize-on-use') && <button type="button" className="button" onClick={confirm}>{t(readiness.state === 'authorize-on-use' ? 'SetupGuide.deferAuth' : 'SetupGuide.confirm')}</button>}
              {step === 'agent' && <button type="button" className="button ghost" disabled={refreshing || !connected} onClick={() => void refresh()}>{t(refreshing ? 'SetupGuide.checking' : 'SetupGuide.refresh')}</button>}
              {step === 'bring' && bringable && <BringOverButton sources={bringable} className={primaryClass} />}
              {step === 'bring' && !bringing && <button type="button" className="button ghost" onClick={() => declineBringOver(host, bringable ?? [])}>{t('BringOver.decline')}</button>}
              {step === 'result' && <button type="button" className={primaryClass} onClick={() => closeBringOutcome(host)}>{t('BringOver.goOn')}</button>}
              {step === 'sources' && progress.sourceChoice === 'pending' && canConfigureSource && <button type="button" className={primaryClass} onClick={() => { updateSetup({ sourceChoice: 'configure' }); goSources() }}>{t('SetupGuide.connectSources')}</button>}
              {step === 'sources' && progress.sourceChoice === 'configure' && canConfigureSource && <button type="button" className={primaryClass} onClick={goSources}>{t(source ? 'SetupGuide.configureSources' : 'SetupGuide.installSources')}</button>}
              {step === 'sources' && progress.sourceChoice === 'configure' && source && features?.includes('plugins') && <button type="button" className="button" onClick={() => openHostSettings(host, 'plugins')}>{t('SetupGuide.installSources')}</button>}
              {step === 'sources' && <button type="button" className="button ghost" onClick={() => updateSetup({ sourceChoice: 'skip' })}>{t('SetupGuide.skipSources')}</button>}
              {step === 'done' && <button type="button" className={primaryClass} onClick={() => updateSetup({ status: 'complete' })}>{t('SetupGuide.finish')}</button>}
              {step === 'done' && <button type="button" className="button" onClick={() => { updateSetup({ status: 'complete' }); startFeatureTour(host) }}>{t('SetupGuide.takeTour')}</button>}
              {(step === 'agent' || settling) && !aside && provider && <button type="button" className="button ghost" onClick={goProviders}>{t('SetupGuide.providers')}</button>}
              {step !== 'done' && <button type="button" className="button ghost setup-guide-exit" onClick={pause} title={t('SetupGuide.resumeHint')}>{t('SetupGuide.pause')}</button>}
            </div>
          </PetSpeech>
        </div>
      </div>
    </aside>
  )
}
