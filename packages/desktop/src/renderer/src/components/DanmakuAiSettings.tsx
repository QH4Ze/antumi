import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AGENT_KINDS,
  agentDescriptor,
  agentReadiness,
  MAX_DANMAKU_HOURLY_REQUESTS,
  MIN_DANMAKU_HOURLY_REQUESTS,
  type AgentKind,
  type ChatCatalog,
  type DanmakuStatus,
  type ModelProvider
} from '@antumi/protocol'
import { useProviderCatalog } from '../agent-models'
import { loadDanmakuStatus, useCore, useDanmakuSupported, useWindowAndCore, useHostKey } from '../core-store'
import type { DanmakuSource } from '../danmaku-preferences'
import { danmakuSettings, type DanmakuSettings } from '../danmaku-settings'
import { t, useLocale } from '../i18n'
import { detectedAgents } from '../installed-agents'
import { agentLabel } from '../labels'
import { dollars } from '../model-cost-format'
import { useHostPreferences } from '../host-preferences'
import { tokens } from '../stat-format'
import { ChatPicker, type PickerOption } from './ChatPicker'
import type { DanmakuPatch } from './DanmakuSettings'
import { ChosenComputersRows, useHostAway } from './HostAway'
import { AgentIcon, SparkIcon } from './icons'
import { Segmented, SettingsGroup, SettingsRow, Stepper } from './SettingsControls'
import { ThisComputersRows } from './ThisComputersRows'

function usageText(usage: DanmakuStatus['usage'] | null): string {
  if (!usage || (usage.requests === 0 && usage.failedRequests === 0)) return t('Danmaku.tokenUsageEmpty')
  if (usage.requests === 0) return t('Danmaku.tokenUsageFailedOnly', { failed: usage.failedRequests })
  if (usage.measuredRequests === 0) return t('Danmaku.tokenUsageUnmeasured', { requests: usage.requests, todayRequests: usage.todayRequests })
  return t('Danmaku.tokenUsageSummary', {
    total: tokens(usage.totalTokens),
    input: tokens(usage.inputTokens),
    output: tokens(usage.outputTokens),
    requests: usage.requests,
    today: tokens(usage.todayTokens),
    todayRequests: usage.todayRequests
  })
}

export function resolveDanmakuRouteDisplay(params: {
  prefs: Pick<DanmakuSettings, 'agent' | 'providerId' | 'model'>
  status: DanmakuStatus | null
  selectedProvider: ModelProvider | null
  modelCatalog: ChatCatalog | null | undefined
}): {
  modelOptions: PickerOption[]
  modelPlaceholder: string
  routeBadgeText: string | null
  routeMissing: boolean
} {
  const { prefs, status, selectedProvider, modelCatalog } = params
  const route = status?.route ?? null
  const autoModel = route ? route.modelLabel ?? route.model : null
  const needsModel = Boolean(!prefs.providerId && prefs.agent && agentDescriptor(prefs.agent).quickNeedsModel && status !== null && !autoModel)

  const modelOptions: PickerOption[] = []
  if (prefs.agent || selectedProvider) {
    const seen = new Set<string>()
    if (!needsModel) {
      modelOptions.push({ value: '', label: t('Danmaku.routeModelAuto', { model: autoModel ?? (status === null ? '…' : t('ChatPicker.defaultModel')) }) })
    }
    for (const entry of modelCatalog?.models ?? []) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      modelOptions.push({ value: entry.id, label: entry.label || entry.id, description: entry.description ?? undefined })
    }
    for (const entry of selectedProvider?.models ?? []) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      modelOptions.push({ value: entry.id, label: entry.label ?? entry.id })
    }
    if (prefs.model && !seen.has(prefs.model)) modelOptions.push({ value: prefs.model, label: prefs.model })
  }

  const routeValue = prefs.providerId ? `provider:${prefs.providerId}` : prefs.agent ? `agent:${prefs.agent}` : 'auto'
  const routeTarget = route ? route.providerName ?? agentLabel(route.agent) : null
  const routeModel = prefs.model ? modelOptions.find((option) => option.value === prefs.model)?.label ?? prefs.model : autoModel
  const routeNeedsModel = Boolean(route && !route.providerId && agentDescriptor(route.agent).quickNeedsModel && !routeModel)
  const routeBadgeText = route && routeTarget
    ? routeModel
      ? t(routeValue === 'auto' ? 'Danmaku.routeMatchedAuto' : 'Danmaku.routeMatchedSelected', { target: routeTarget, model: routeModel })
      : routeNeedsModel
        ? t('Danmaku.routeNeedsModel', { target: routeTarget })
        : t('Danmaku.routeMatchedAutoDefault', { target: routeTarget })
    : status !== null
      ? t('Danmaku.routeMatchedUnavailable')
      : null

  return {
    modelOptions,
    modelPlaceholder: needsModel ? t('SettingsPage.pickQuickModel') : modelOptions[0]?.label ?? t('ChatPicker.defaultModel'),
    routeBadgeText,
    routeMissing: !route || routeNeedsModel
  }
}

// Whether a model writes lines, which one, how often it may, and what it has cost.
export function DanmakuAiSettings({ prefs, patch }: { prefs: DanmakuSettings; patch: DanmakuPatch }) {
  const host = useHostKey()
  const language = useLocale((s) => s.language)
  const aiSupported = useDanmakuSupported()
  // One out of reach cannot say whether it has a model to write lines: what is picked here still shows as picked.
  const away = useHostAway() !== null
  const offered = aiSupported || away
  const modelProviders = useCore((s) => s.modelProviders)
  const environment = useCore((s) => s.environment)
  const disabledAgents = useHostPreferences((s) => s.disabledAgents)
  const activeConversationId = useWindowAndCore((w, s) =>
    w.selectedConversationId ?? (w.selectedId ? s.tasks[w.selectedId]?.conversationId ?? null : null)
  )
  const [status, setStatus] = useState<DanmakuStatus | null>(null)
  const [statusBusy, setStatusBusy] = useState(false)

  // Without the picked model: the route then names the one "automatic" would use.
  const refreshStatus = useCallback(async () => {
    if (!aiSupported) return
    setStatusBusy(true)
    const current = danmakuSettings(host)
    const info = await loadDanmakuStatus(host, {
      ...(current.providerId ? { providerId: current.providerId } : {}),
      ...(current.agent ? { agent: current.agent } : {}),
      ...(!current.providerId && !current.agent && activeConversationId ? { conversationId: activeConversationId } : {})
    })
    if (info) setStatus(info)
    setStatusBusy(false)
  }, [activeConversationId, aiSupported, host])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus, prefs.providerId, prefs.agent, modelProviders, environment])

  const selectedProvider = useMemo(
    () => (prefs.providerId ? modelProviders.find((item) => item.id === prefs.providerId) ?? null : null),
    [modelProviders, prefs.providerId]
  )
  const catalogAgent = prefs.agent ?? selectedProvider?.agents[0] ?? null
  const modelCatalog = useProviderCatalog(catalogAgent, prefs.providerId, Boolean(prefs.agent || prefs.providerId))

  const routeOptions = useMemo<PickerOption[]>(() => {
    const installed = environment ? detectedAgents(environment) : null
    const offered: AgentKind[] = (status?.agents ?? []).filter((agent) =>
      !disabledAgents.includes(agent) && (!installed || installed.includes(agent)))
    // The one picked stays listed while status loads or after it stopped being offered.
    if (prefs.agent && !offered.includes(prefs.agent)) offered.push(prefs.agent)
    const list: PickerOption[] = [{ value: 'auto', label: t('Danmaku.routeAuto') }]
    for (const provider of modelProviders) {
      const smallLabel = provider.models.find((entry) => entry.id === provider.smallModel)?.label ?? provider.smallModel
      list.push({ value: `provider:${provider.id}`, label: t('Danmaku.providerOption', { name: provider.name }), description: smallLabel })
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
        description: ready ? t('Danmaku.routeAgentReady') : t('Danmaku.routeAgentNeedsSignIn'),
        icon: <AgentIcon agent={agent} />
      })
    }
    return list
  }, [disabledAgents, environment, modelProviders, prefs.agent, status, language])

  const route = status?.route ?? null
  const { modelOptions, modelPlaceholder, routeBadgeText, routeMissing } = useMemo(
    () => resolveDanmakuRouteDisplay({ prefs: { agent: prefs.agent, providerId: prefs.providerId, model: prefs.model }, status, selectedProvider, modelCatalog }),
    [language, modelCatalog, prefs.agent, prefs.model, prefs.providerId, selectedProvider, status]
  )

  const routeValue = prefs.providerId ? `provider:${prefs.providerId}` : prefs.agent ? `agent:${prefs.agent}` : 'auto'

  const onRouteChange = (value: string) => {
    if (value === 'auto') {
      patch({ providerId: null, agent: null, model: '' })
    } else if (value.startsWith('provider:')) {
      patch({ providerId: value.slice('provider:'.length), agent: null, model: '' })
    } else if (value.startsWith('agent:')) {
      const agent = AGENT_KINDS.find((kind) => kind === value.slice('agent:'.length)) ?? null
      patch({ agent, providerId: null, model: '' })
    }
  }

  const usage = status?.usage ?? null
  const lastModelName = usage?.lastModelLabel ?? usage?.lastModel ?? null
  const lastModelLabel = lastModelName
    ? (usage?.lastAgent ? `${agentLabel(usage.lastAgent)} · ${lastModelName}` : lastModelName)
    : null

  return (
    <SettingsGroup title={t('Danmaku.aiGroup')} icon={<SparkIcon />}>
      <ThisComputersRows><SettingsRow
        label={t('Danmaku.source')}
        description={!offered ? t('Danmaku.aiUnavailable') : t('Danmaku.sourceDescription')}
        control={(labelId) => (
          <Segmented<DanmakuSource>
            labelId={labelId}
            value={offered ? prefs.source : 'local'}
            options={[
              { value: 'local', label: t('Danmaku.sourceLocal') },
              { value: 'hybrid', label: t('Danmaku.sourceHybrid') },
              { value: 'ai', label: t('Danmaku.sourceAi') }
            ]}
            onChange={(source) => patch({ source })}
          />
        )}
      /></ThisComputersRows>
      {offered && prefs.source !== 'local' && (
        <>
          <ChosenComputersRows quiet><SettingsRow
            label={t('Danmaku.route')}
            description={
              <>
                <span>{t('Danmaku.routeDescription')}</span>
                {routeBadgeText && (
                  <div>
                    <span className="danmaku-route-resolved" data-missing={routeMissing ? 'true' : undefined}>
                      {route && <AgentIcon agent={route.agent} />}
                      <span className="danmaku-route-resolved-text">{routeBadgeText}</span>
                    </span>
                  </div>
                )}
              </>
            }
            control={(labelId) => (
              <span className="danmaku-route-controls">
                <ChatPicker
                  id={labelId}
                  label={t('Danmaku.route')}
                  value={routeValue}
                  placeholder={t('Danmaku.routeAuto')}
                  options={routeOptions}
                  placement="below"
                  align="end"
                  onChange={onRouteChange}
                />
                {modelOptions.length > 0 && (
                  <ChatPicker
                    label={t('Danmaku.routeModelLabel')}
                    value={prefs.model}
                    placeholder={modelPlaceholder}
                    options={modelOptions}
                    search={modelOptions.length > 1 ? { label: t('ChatPicker.searchModels'), empty: t('ChatPicker.noMatchingModels') } : undefined}
                    placement="below"
                    align="end"
                    onChange={(model) => patch({ model })}
                  />
                )}
              </span>
            )}
          /></ChosenComputersRows>
          <ThisComputersRows><SettingsRow
            label={t('Danmaku.hourlyLimit')}
            description={away ? undefined : t('Danmaku.hourlyLimitDescription', { used: usage?.hourRequests ?? 0, limit: prefs.hourlyAiLimit })}
            control={(labelId) => (
              <Stepper
                labelId={labelId}
                value={prefs.hourlyAiLimit}
                min={MIN_DANMAKU_HOURLY_REQUESTS}
                max={MAX_DANMAKU_HOURLY_REQUESTS}
                step={5}
                unit="/h"
                onChange={(hourlyAiLimit) => patch({ hourlyAiLimit })}
              />
            )}
          /></ThisComputersRows>
        </>
      )}
      {offered && (
        <ChosenComputersRows quiet><SettingsRow
          label={t('Danmaku.tokenUsage')}
          description={
            <>
              <span>{usageText(usage)}</span>
              {usage && (usage.costUsd !== null || lastModelLabel || (usage.requests > 0 && usage.failedRequests > 0)) && (
                <div className="danmaku-usage-meta">
                  {usage.requests > 0 && usage.failedRequests > 0 && (
                    <span>{t('Danmaku.tokenUsageFailedCount', { failed: usage.failedRequests })}</span>
                  )}
                  {usage.costUsd !== null && <span>{t('Danmaku.tokenUsageCost', { cost: dollars(usage.costUsd) })}</span>}
                  {lastModelLabel && <span>{t('Danmaku.tokenUsageLastModel', { model: lastModelLabel })}</span>}
                </div>
              )}
            </>
          }
          control={() => (
            <span className="danmaku-corpus-actions">
              <span className="danmaku-usage-badge">{t('Danmaku.tokenUsageBadge', { tokens: tokens(usage?.totalTokens ?? 0) })}</span>
              <button type="button" className="button ghost" disabled={statusBusy} onClick={() => void refreshStatus()}>
                {t('Danmaku.corpusRefresh')}
              </button>
            </span>
          )}
        /></ChosenComputersRows>
      )}
    </SettingsGroup>
  )
}
