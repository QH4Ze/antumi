import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AGENT_KINDS,
  agentReadiness,
  type AgentKind,
  type ThinkingAiSource,
  type ThinkingChannel,
  type ThinkingDiagnoseResult,
  type ThinkingLayout,
  type ThinkingPolishStyle,
  type ThinkingTranslateMode,
  type ThinkingTrigger
} from '@antumi/protocol'
import { useProviderCatalog } from '../agent-models'
import { useChat } from '../chat-state'
import { useCore, useThinkingTranslateSupported } from '../core-store'
import { t, useLocale } from '../i18n'
import { detectedAgents } from '../installed-agents'
import { agentLabel } from '../labels'
import { usePreferences } from '../preferences'
import {
  clearThinkingChannelKey,
  clearThinkingTranslateCache,
  deleteThinkingChannel,
  diagnoseThinkingTranslate,
  fetchThinkingChannelModels,
  loadThinkingTranslateSettings,
  saveThinkingChannel,
  testThinkingChannel,
  updateThinkingTranslateSettings,
  useThinkingTranslate
} from '../thinking-translate'
import { ChatPicker, type PickerOption } from './ChatPicker'
import { AgentIcon } from './icons'
import { Segmented, SettingsGroup, SettingsRow } from './SettingsControls'
import './thinking-translate-settings.css'

type Feedback = { ok: boolean; text: string } | null

export function ThinkingTranslateSettings() {
  const language = useLocale((s) => s.language)
  const supported = useThinkingTranslateSupported()
  const connected = useCore((s) => s.connection === 'connected')
  const modelProviders = useCore((s) => s.modelProviders)
  const environment = useCore((s) => s.environment)
  const disabledAgents = usePreferences((s) => s.disabledAgents)
  const translateTo = usePreferences((s) => s.translateTo)
  const activeConversationId = useCore((s) =>
    s.selectedConversationId ?? (s.selectedId ? s.tasks[s.selectedId]?.conversationId ?? null : null)
  )
  const activeChatItems = useChat((s) => (activeConversationId ? s[activeConversationId]?.items : undefined))
  const state = useThinkingTranslate((s) => s.state)

  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null)
  const [creatingChannel, setCreatingChannel] = useState(false)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [customPrompt, setCustomPrompt] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [promptFeedback, setPromptFeedback] = useState<Feedback>(null)
  const [diagnosis, setDiagnosis] = useState<ThinkingDiagnoseResult | null>(null)

  const settings = state?.settings ?? null

  useEffect(() => {
    if (!connected || !supported) return
    void loadThinkingTranslateSettings(activeConversationId)
  }, [connected, supported, activeConversationId, modelProviders, environment])

  const activeChannel: ThinkingChannel | null = useMemo(() => {
    if (!settings || creatingChannel) return null
    const id = selectedChannelId ?? settings.activeChannelId
    return settings.channels.find((ch) => ch.id === id) ?? settings.channels[0] ?? null
  }, [creatingChannel, selectedChannelId, settings])

  useEffect(() => {
    if (creatingChannel) return
    if (!activeChannel) return
    setSelectedChannelId(activeChannel.id)
    setName(activeChannel.name)
    setBaseUrl(activeChannel.baseUrl)
    setModel(activeChannel.model)
    setApiKey('')
    setFetchedModels([])
  }, [activeChannel?.id, activeChannel?.name, activeChannel?.baseUrl, activeChannel?.model, creatingChannel])

  const localHasReasoningText = useMemo(() => {
    if (!activeConversationId) return 'no-conversation' as const
    if (!activeChatItems) return null
    return activeChatItems.some((item) => item.kind === 'reasoning' && item.text.trim().length > 0)
      ? ('has-text' as const)
      : ('no-text' as const)
  }, [activeChatItems, activeConversationId])

  const reasoningStatus = diagnosis?.conversationHasReasoning ?? localHasReasoningText
  const showNoReasoningWarning = reasoningStatus === 'no-text'

  const smallRoute = settings?.smallModelRoute ?? { providerId: null, agent: null, model: null }
  const selectedProvider = useMemo(
    () => (smallRoute.providerId ? modelProviders.find((item) => item.id === smallRoute.providerId) ?? null : null),
    [modelProviders, smallRoute.providerId]
  )
  const catalogAgent = smallRoute.agent ?? selectedProvider?.agents[0] ?? null
  const modelCatalog = useProviderCatalog(catalogAgent, smallRoute.providerId, Boolean(smallRoute.agent || smallRoute.providerId))

  const routeOptions = useMemo<PickerOption[]>(() => {
    const installed = environment ? detectedAgents(environment) : null
    const offered: AgentKind[] = (state?.smallModelAgents ?? []).filter((agent) =>
      !disabledAgents.includes(agent) && (!installed || installed.includes(agent)))
    if (smallRoute.agent && !offered.includes(smallRoute.agent)) offered.push(smallRoute.agent)
    const list: PickerOption[] = [{ value: 'auto', label: t('ThinkingTranslate.routeAuto') }]
    for (const provider of modelProviders) {
      const smallLabel = provider.models.find((entry) => entry.id === provider.smallModel)?.label ?? provider.smallModel
      list.push({ value: `provider:${provider.id}`, label: t('ThinkingTranslate.providerOption', { name: provider.name }), description: smallLabel })
    }
    const agents = offered.map((agent) => {
      const readiness = agentReadiness(agent, environment, disabledAgents, modelProviders)
      return { agent, ready: readiness.state === 'ready' || readiness.state === 'authorize-on-use' || readiness.state === 'unknown-auth' }
    })
    agents.sort((a, b) => Number(b.ready) - Number(a.ready))
    for (const { agent, ready } of agents) {
      list.push({
        value: `agent:${agent}`,
        label: agentLabel(agent),
        description: ready ? t('ThinkingTranslate.routeAgentReady') : t('ThinkingTranslate.routeAgentNeedsSignIn'),
        icon: <AgentIcon agent={agent} />
      })
    }
    return list
  }, [disabledAgents, environment, language, modelProviders, smallRoute.agent, state?.smallModelAgents])

  const resolvedSmall = state?.resolvedSmallModel ?? null
  const autoModel = resolvedSmall ? resolvedSmall.modelLabel ?? resolvedSmall.model : null

  const modelOptions = useMemo<PickerOption[]>(() => {
    if (!smallRoute.agent && !selectedProvider) return []
    const seen = new Set<string>()
    const list: PickerOption[] = [{ value: '', label: t('ThinkingTranslate.routeModelAuto', { model: autoModel ?? t('ChatPicker.defaultModel') }) }]
    for (const entry of modelCatalog?.models ?? []) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      list.push({ value: entry.id, label: entry.label || entry.id, description: entry.description ?? undefined })
    }
    for (const entry of selectedProvider?.models ?? []) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      list.push({ value: entry.id, label: entry.label ?? entry.id })
    }
    if (smallRoute.model && !seen.has(smallRoute.model)) list.push({ value: smallRoute.model, label: smallRoute.model })
    return list
  }, [autoModel, language, modelCatalog, selectedProvider, smallRoute.agent, smallRoute.model])

  const routeValue = smallRoute.providerId ? `provider:${smallRoute.providerId}` : smallRoute.agent ? `agent:${smallRoute.agent}` : 'auto'
  const routeTarget = resolvedSmall ? resolvedSmall.providerName ?? agentLabel(resolvedSmall.agent) : null
  const routeModel = smallRoute.model ? modelOptions.find((opt) => opt.value === smallRoute.model)?.label ?? smallRoute.model : autoModel
  const routeBadgeText = resolvedSmall && routeTarget
    ? routeModel
      ? t(routeValue === 'auto' ? 'ThinkingTranslate.routeMatchedAuto' : 'ThinkingTranslate.routeMatchedSelected', { target: routeTarget, model: routeModel })
      : t('ThinkingTranslate.routeMatchedAutoDefault', { target: routeTarget })
    : state !== null
      ? t('ThinkingTranslate.routeMatchedUnavailable')
      : null

  const patchSettings = useCallback(async (patch: Parameters<typeof updateThinkingTranslateSettings>[0]) => {
    try {
      await updateThinkingTranslateSettings({ ...patch, ...(activeConversationId ? { conversationId: activeConversationId } : {}) })
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    }
  }, [activeConversationId])

  const onRouteChange = (value: string) => {
    if (value === 'auto') {
      void patchSettings({ smallModelRoute: { providerId: null, agent: null, model: null } })
    } else if (value.startsWith('provider:')) {
      void patchSettings({ smallModelRoute: { providerId: value.slice('provider:'.length), agent: null, model: null } })
    } else if (value.startsWith('agent:')) {
      const agent = AGENT_KINDS.find((kind) => kind === value.slice('agent:'.length)) ?? null
      void patchSettings({ smallModelRoute: { providerId: null, agent, model: null } })
    }
  }

  const onSelectChannel = (ch: ThinkingChannel) => {
    setCreatingChannel(false)
    setSelectedChannelId(ch.id)
    setFeedback(null)
    if (settings?.activeChannelId !== ch.id) {
      void patchSettings({ activeChannelId: ch.id })
    }
  }

  const onStartCreateChannel = () => {
    setCreatingChannel(true)
    setSelectedChannelId(null)
    setName('')
    setBaseUrl('')
    setApiKey('')
    setModel('')
    setFetchedModels([])
    setFeedback(null)
  }

  const onSaveChannel = async () => {
    if (!name.trim()) {
      setFeedback({ ok: false, text: t('ThinkingTranslate.channelNameRequired') })
      return
    }
    setBusyAction('save')
    setFeedback(null)
    try {
      const next = await saveThinkingChannel({
        id: creatingChannel ? null : (activeChannel?.id ?? null),
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        activate: true
      })
      setCreatingChannel(false)
      setSelectedChannelId(next.settings.activeChannelId)
      setApiKey('')
      setFeedback({ ok: true, text: t('ThinkingTranslate.channelSaved') })
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  const onDeleteChannel = async (id: string) => {
    setBusyAction('delete')
    setFeedback(null)
    try {
      const next = await deleteThinkingChannel(id)
      setCreatingChannel(false)
      setSelectedChannelId(next.settings.activeChannelId)
      setFeedback({ ok: true, text: t('ThinkingTranslate.channelDeleted') })
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  const onClearKey = async () => {
    if (!activeChannel) return
    setBusyAction('clearKey')
    setFeedback(null)
    try {
      await clearThinkingChannelKey(activeChannel.id)
      setApiKey('')
      setFeedback({ ok: true, text: t('ThinkingTranslate.keyCleared') })
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  const onFetchModels = async () => {
    setBusyAction('models')
    setFeedback(null)
    const res = await fetchThinkingChannelModels({
      channelId: creatingChannel ? null : (activeChannel?.id ?? null),
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim() || undefined
    })
    setBusyAction(null)
    if (res.ok) {
      setFetchedModels(res.models)
      setFeedback({ ok: true, text: res.models.length ? t('ThinkingTranslate.modelsFetched', { count: res.models.length }) : (res.message ?? t('ThinkingTranslate.modelsEmpty')) })
    } else {
      setFeedback({ ok: false, text: res.message ?? t('ThinkingTranslate.modelsFetchFailed') })
    }
  }

  const onTestChannel = async () => {
    setBusyAction('test')
    setFeedback(null)
    const res = await testThinkingChannel({
      channelId: creatingChannel ? null : (activeChannel?.id ?? null),
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim() || undefined,
      model: model.trim()
    })
    setBusyAction(null)
    if (res.ok) {
      setFeedback({ ok: true, text: t('ThinkingTranslate.testPassed', { ms: res.latencyMs, reply: res.reply ?? '' }) })
    } else {
      setFeedback({ ok: false, text: res.message ?? t('ThinkingTranslate.testFailed') })
    }
  }

  const onClearCache = async () => {
    setBusyAction('clearCache')
    setFeedback(null)
    try {
      await clearThinkingTranslateCache()
      setFeedback({ ok: true, text: t('ThinkingTranslate.cacheCleared') })
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  const onDiagnose = async () => {
    setBusyAction('diagnose')
    try {
      const result = await diagnoseThinkingTranslate(activeConversationId, translateTo)
      setDiagnosis(result)
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  const onSavePrompt = async () => {
    setBusyAction('prompt')
    setPromptFeedback(null)
    try {
      await updateThinkingTranslateSettings({ customPrompt: customPrompt.trim() })
      setCustomPrompt('')
      setPromptFeedback({ ok: true, text: t('ThinkingTranslate.promptSaved') })
    } catch (error) {
      setPromptFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  const onClearPrompt = async () => {
    setBusyAction('prompt')
    setPromptFeedback(null)
    try {
      await updateThinkingTranslateSettings({ customPrompt: null })
      setCustomPrompt('')
      setPromptFeedback({ ok: true, text: t('ThinkingTranslate.promptCleared') })
    } catch (error) {
      setPromptFeedback({ ok: false, text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyAction(null)
    }
  }

  if (!supported) {
    return (
      <SettingsGroup title={t('ThinkingTranslate.sectionTitle')}>
        <p className="muted" style={{ padding: '12px 0' }}>{t('ThinkingTranslate.coreTooOld')}</p>
      </SettingsGroup>
    )
  }

  const mode: ThinkingTranslateMode = settings?.mode ?? 'off'
  const aiSource: ThinkingAiSource = settings?.aiSource ?? 'small-model'
  const trigger: ThinkingTrigger = settings?.trigger ?? 'on-finish'
  const layout: ThinkingLayout = settings?.layout ?? 'immersive'
  const style: ThinkingPolishStyle = settings?.style ?? 'concise'
  const translateToolSummary = settings?.translateToolSummary ?? false
  const translateSessionTitle = settings?.translateSessionTitle ?? false
  const cacheCount = state?.cacheCount ?? 0

  return (
    <SettingsGroup title={t('ThinkingTranslate.sectionTitle')}>
      <SettingsRow
        label={t('ThinkingTranslate.modeLabel')}
        description={t('ThinkingTranslate.modeDescription')}
        control={(labelId) => (
          <Segmented<ThinkingTranslateMode>
            labelId={labelId}
            value={mode}
            options={[
              { value: 'off', label: t('ThinkingTranslate.modeOff') },
              { value: 'machine', label: t('ThinkingTranslate.modeMachine') },
              { value: 'ai', label: t('ThinkingTranslate.modeAi') }
            ]}
            onChange={(next) => void patchSettings({ mode: next })}
          />
        )}
      />

      {mode === 'ai' && (
        <SettingsRow
          label={t('ThinkingTranslate.aiSourceLabel')}
          description={t('ThinkingTranslate.aiSourceDescription')}
          control={(labelId) => (
            <Segmented<ThinkingAiSource>
              labelId={labelId}
              value={aiSource}
              options={[
                { value: 'small-model', label: t('ThinkingTranslate.aiSourceSmallModel') },
                { value: 'custom', label: t('ThinkingTranslate.aiSourceCustom') }
              ]}
              onChange={(next) => void patchSettings({ aiSource: next })}
            />
          )}
        />
      )}

      {mode === 'ai' && aiSource === 'small-model' && (
        <SettingsRow
          label={t('ThinkingTranslate.smallModelRouteLabel')}
          description={
            <>
              <span>{t('ThinkingTranslate.smallModelRouteDescription')}</span>
              {routeBadgeText && (
                <div>
                  <span className="thinking-route-badge" data-missing={!resolvedSmall ? 'true' : undefined}>
                    {resolvedSmall && <AgentIcon agent={resolvedSmall.agent} />}
                    <span>{routeBadgeText}</span>
                  </span>
                </div>
              )}
            </>
          }
          control={(labelId) => (
            <span className="thinking-route-controls">
              <ChatPicker
                id={labelId}
                label={t('ThinkingTranslate.smallModelRouteLabel')}
                value={routeValue}
                placeholder={t('ThinkingTranslate.routeAuto')}
                options={routeOptions}
                placement="below"
                align="end"
                onChange={onRouteChange}
              />
              {modelOptions.length > 0 && (
                <ChatPicker
                  label={t('ThinkingTranslate.smallModelPickerLabel')}
                  value={smallRoute.model ?? ''}
                  placeholder={t('ThinkingTranslate.routeModelAuto', { model: autoModel ?? t('ChatPicker.defaultModel') })}
                  options={modelOptions}
                  placement="below"
                  align="end"
                  onChange={(next) => void patchSettings({ smallModelRoute: { ...smallRoute, model: next || null } })}
                />
              )}
            </span>
          )}
        />
      )}

      <SettingsRow
        label={t('ThinkingTranslate.triggerLabel')}
        description={t('ThinkingTranslate.triggerDescription')}
        control={(labelId) => (
          <Segmented<ThinkingTrigger>
            labelId={labelId}
            value={trigger}
            options={[
              { value: 'on-finish', label: t('ThinkingTranslate.triggerOnFinish') },
              { value: 'on-expand', label: t('ThinkingTranslate.triggerOnExpand') }
            ]}
            onChange={(next) => void patchSettings({ trigger: next })}
          />
        )}
      />

      <SettingsRow
        label={t('ThinkingTranslate.layoutLabel')}
        description={t('ThinkingTranslate.layoutDescription')}
        control={(labelId) => (
          <Segmented<ThinkingLayout>
            labelId={labelId}
            value={layout}
            options={[
              { value: 'immersive', label: t('ThinkingTranslate.layoutImmersive') },
              { value: 'bilingual', label: t('ThinkingTranslate.layoutBilingual') }
            ]}
            onChange={(next) => void patchSettings({ layout: next })}
          />
        )}
      />

      <div className="thinking-info-box">
        <p className="thinking-info-text">{t('ThinkingTranslate.infoBanner')}</p>
        <div className="thinking-info-actions">
          <button type="button" className="button ghost" disabled={busyAction === 'diagnose'} onClick={() => void onDiagnose()}>
            {busyAction === 'diagnose' ? t('ThinkingTranslate.diagnosing') : t('ThinkingTranslate.diagnoseButton')}
          </button>
          <button type="button" className="button ghost" disabled={busyAction === 'clearCache'} onClick={() => void onClearCache()}>
            {t('ThinkingTranslate.clearCache')}
          </button>
          <span className="thinking-cache-badge">{t('ThinkingTranslate.cacheCount', { count: cacheCount })}</span>
        </div>
        {showNoReasoningWarning && <p className="thinking-warning-note">{t('ThinkingTranslate.noReasoningWarning')}</p>}
        {diagnosis && (
          <div className="thinking-diagnose-list">
            <div className="thinking-diagnose-item">
              <span className="thinking-diagnose-dot" data-ok={String(diagnosis.proxy.ok)} />
              <span>{diagnosis.proxy.message}</span>
            </div>
            <div className="thinking-diagnose-item">
              <span className="thinking-diagnose-dot" data-ok={String(diagnosis.engine.ok)} />
              <span>{diagnosis.engine.label}: {diagnosis.engine.message}</span>
            </div>
          </div>
        )}
      </div>

      <SettingsRow
        label={t('ThinkingTranslate.toolSummaryLabel')}
        description={t('ThinkingTranslate.toolSummaryDescription')}
        control={(labelId) => (
          <button
            id={labelId}
            type="button"
            className="thinking-status-toggle"
            data-active={String(translateToolSummary)}
            aria-pressed={translateToolSummary}
            onClick={() => void patchSettings({ translateToolSummary: !translateToolSummary })}
          >
            {translateToolSummary ? t('ThinkingTranslate.stateOn') : t('ThinkingTranslate.stateOff')}
          </button>
        )}
      />

      <SettingsRow
        label={t('ThinkingTranslate.sessionTitleLabel')}
        description={t('ThinkingTranslate.sessionTitleDescription')}
        control={(labelId) => (
          <button
            id={labelId}
            type="button"
            className="thinking-status-toggle"
            data-active={String(translateSessionTitle)}
            aria-pressed={translateSessionTitle}
            onClick={() => void patchSettings({ translateSessionTitle: !translateSessionTitle })}
          >
            {translateSessionTitle ? t('ThinkingTranslate.stateOn') : t('ThinkingTranslate.stateOff')}
          </button>
        )}
      />

      {mode === 'ai' && (
        <>
          <SettingsRow
            label={t('ThinkingTranslate.styleLabel')}
            description={t('ThinkingTranslate.styleDescription')}
            control={(labelId) => (
              <Segmented<ThinkingPolishStyle>
                labelId={labelId}
                value={style}
                options={[
                  { value: 'engineering', label: t('ThinkingTranslate.styleEngineering') },
                  { value: 'concise', label: t('ThinkingTranslate.styleConcise') },
                  { value: 'custom', label: t('ThinkingTranslate.styleCustom') }
                ]}
                onChange={(next) => void patchSettings({ style: next })}
              />
            )}
          />

          {style === 'custom' && (
            <div className="thinking-prompt-editor">
              <div className="thinking-prompt-head">
                <span>
                  {settings?.hasCustomPrompt
                    ? t('ThinkingTranslate.promptSavedBadge', { mask: settings.customPromptMask ?? '' })
                    : t('ThinkingTranslate.promptNotSet')}
                </span>
                <div className="thinking-channel-actions">
                  <button type="button" className="button primary" disabled={!customPrompt.trim() || busyAction === 'prompt'} onClick={() => void onSavePrompt()}>
                    {t('ThinkingTranslate.savePrompt')}
                  </button>
                  {settings?.hasCustomPrompt && (
                    <button type="button" className="button ghost" disabled={busyAction === 'prompt'} onClick={() => void onClearPrompt()}>
                      {t('ThinkingTranslate.clearPrompt')}
                    </button>
                  )}
                </div>
              </div>
              <textarea
                className="thinking-prompt-textarea"
                value={customPrompt}
                placeholder={settings?.hasCustomPrompt ? t('ThinkingTranslate.promptKeepPlaceholder') : t('ThinkingTranslate.promptPlaceholder')}
                onChange={(e) => setCustomPrompt(e.target.value)}
              />
              {promptFeedback && <p className="thinking-feedback" data-error={String(!promptFeedback.ok)}>{promptFeedback.text}</p>}
            </div>
          )}
        </>
      )}

      {mode === 'ai' && aiSource === 'custom' && (
        <div className="thinking-channel-section">
          <div className="thinking-channel-header">
            <span className="thinking-channel-title">{t('ThinkingTranslate.channelPresetsTitle')}</span>
            <div className="thinking-channel-pills">
              {(settings?.channels ?? []).map((ch) => {
                const isActive = !creatingChannel && activeChannel?.id === ch.id
                const canDelete = (settings?.channels.length ?? 0) > 1
                return (
                  <span key={ch.id} className="thinking-channel-pill" data-active={String(isActive)}>
                    <button type="button" className="chat-reasoning-action" style={{ color: 'inherit', fontSize: 'inherit' }} onClick={() => onSelectChannel(ch)}>
                      {ch.name}
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        className="thinking-channel-pill-remove"
                        aria-label={t('ThinkingTranslate.deleteChannel')}
                        onClick={() => void onDeleteChannel(ch.id)}
                      >
                        ×
                      </button>
                    )}
                  </span>
                )
              })}
              <button type="button" className="thinking-channel-pill" data-active={String(creatingChannel)} onClick={onStartCreateChannel}>
                {t('ThinkingTranslate.addChannel')}
              </button>
            </div>
          </div>

          <div className="thinking-channel-grid">
            <label className="thinking-field">
              <span className="thinking-field-head">
                <span className="thinking-field-label">{t('ThinkingTranslate.channelName')}</span>
              </span>
              <input
                type="text"
                className="input"
                value={name}
                placeholder={t('ThinkingTranslate.channelNamePlaceholder')}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <label className="thinking-field">
              <span className="thinking-field-head">
                <span className="thinking-field-label">{t('ThinkingTranslate.baseUrl')}</span>
              </span>
              <input
                type="url"
                className="input mono"
                value={baseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>

            <div className="thinking-field">
              <div className="thinking-field-head">
                <span className="thinking-field-label">{t('ThinkingTranslate.apiKey')}</span>
                {!creatingChannel && activeChannel?.hasKey && (
                  <span className="thinking-key-meta">
                    <span>✓ {activeChannel.keyMask}</span>
                    <button type="button" className="button ghost" disabled={busyAction === 'clearKey'} onClick={() => void onClearKey()}>
                      {t('ThinkingTranslate.clearKey')}
                    </button>
                  </span>
                )}
              </div>
              <input
                type="password"
                className="input mono"
                value={apiKey}
                autoComplete="off"
                placeholder={!creatingChannel && activeChannel?.hasKey
                  ? t('ThinkingTranslate.keySavedPlaceholder', { mask: activeChannel.keyMask ?? '' })
                  : 'sk-...'}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>

            <div className="thinking-field">
              <div className="thinking-field-head">
                <span className="thinking-field-label">{t('ThinkingTranslate.modelId')}</span>
              </div>
              <div className="thinking-inline-row">
                <input
                  type="text"
                  className="input mono"
                  value={model}
                  placeholder="deepseek-v4.1-flash"
                  onChange={(e) => setModel(e.target.value)}
                />
                <button type="button" className="button ghost" disabled={busyAction === 'models'} onClick={() => void onFetchModels()}>
                  {busyAction === 'models' ? t('ThinkingTranslate.fetchingModels') : t('ThinkingTranslate.fetchModels')}
                </button>
              </div>
              {fetchedModels.length > 0 && (
                <div className="thinking-model-picks">
                  {fetchedModels.slice(0, 60).map((entry) => (
                    <button
                      key={entry}
                      type="button"
                      className="thinking-model-chip"
                      data-active={String(model === entry)}
                      onClick={() => setModel(entry)}
                    >
                      {entry}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="thinking-channel-actions">
            <button type="button" className="button primary" disabled={busyAction === 'save'} onClick={() => void onSaveChannel()}>
              {busyAction === 'save' ? t('ThinkingTranslate.savingChannel') : t('ThinkingTranslate.saveChannel')}
            </button>
            <button type="button" className="button ghost" disabled={busyAction === 'test'} onClick={() => void onTestChannel()}>
              {busyAction === 'test' ? t('ThinkingTranslate.testingChannel') : t('ThinkingTranslate.testChannel')}
            </button>
            <button type="button" className="button ghost" disabled={busyAction === 'clearCache'} onClick={() => void onClearCache()}>
              {t('ThinkingTranslate.clearCache')}
            </button>
            <span className="thinking-cache-badge">{t('ThinkingTranslate.cacheCount', { count: cacheCount })}</span>
          </div>

          {feedback && <p className="thinking-feedback" data-error={String(!feedback.ok)}>{feedback.text}</p>}
          <p className="thinking-privacy-hint">{t('ThinkingTranslate.privacyHint')}</p>
        </div>
      )}
    </SettingsGroup>
  )
}
