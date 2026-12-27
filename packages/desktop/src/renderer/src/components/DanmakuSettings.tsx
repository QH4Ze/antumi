import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_DANMAKU_CUSTOM_PROMPT, type DanmakuCorpusInfo, type DanmakuEventKind, type DanmakuVariant } from '@antumi/protocol'
import { clearDanmakuCorpus, loadDanmakuCorpus, useDanmakuSupported, useHostKey } from '../core-store'
import type { DanmakuActivity } from '../danmaku-events'
import { pickDanmakuSkin } from '../danmaku-lanes'
import { CUSTOM_PERSONA_PRESETS, fillDanmakuLine, LocalDanmakuBank } from '../danmaku-local'
import { DEFAULT_DANMAKU_MODEL, DEFAULT_DANMAKU_PREFERENCES, type DanmakuItemSkin, type DanmakuScope } from '../danmaku-preferences'
import { changeDanmaku, useDanmakuSettings, type DanmakuSettings as DanmakuSettingsOf } from '../danmaku-settings'
import { danmakuVoice, pickDanmakuPresentation, type DanmakuRenderItem } from '../danmaku-scheduler'
import { contentText, t, useLocale } from '../i18n'
import { usePreferences } from '../preferences'
import { useReducedMotion } from '../reduced-motion'
import { DanmakuAiSettings } from './DanmakuAiSettings'
import { DanmakuDisplaySettings } from './DanmakuDisplaySettings'
import { DanmakuSavedLines } from './DanmakuSavedLines'
import { ChosenComputersRows, useHostAway } from './HostAway'
import { DanmakuStage, type DanmakuStageHandle } from './DanmakuStage'
import { DanmakuIcon } from './icons'
import { Segmented, SettingsGroup, SettingsRow, Toggle } from './SettingsControls'
import { RowHeading, ThisComputersRows } from './ThisComputersRows'
import './danmaku-settings.css'

export type DanmakuPatch = (next: Partial<DanmakuSettingsOf>) => void

// Enough of the newest saved lines for the preview to mix some in.
const PREVIEW_CORPUS_LINES = 120

const SAMPLE_KIND: Record<DanmakuVariant, DanmakuEventKind> = {
  chatter: 'nudge',
  progress: 'progress',
  highlight: 'progress',
  spotlight: 'progress',
  milestone: 'completed',
  alert: 'awaiting'
}

function sampleActivity(): DanmakuActivity {
  return {
    key: 'preview:task',
    mode: 'task',
    title: t('Danmaku.previewSampleTitle'),
    agent: 'claude',
    actor: 'Claude',
    action: 'danmaku-lanes.ts · vitest',
    state: 'running',
    elapsedSec: 220,
    extra: '2/4',
    target: { kind: 'task', id: 'preview' },
    isCurrent: false
  }
}

export function DanmakuSettings() {
  const host = useHostKey()
  const prefs = useDanmakuSettings()
  const locale = useLocale((s) => s.locale)
  const reduced = useReducedMotion()
  const reducedRef = useRef(reduced)
  reducedRef.current = reduced
  const aiSupported = useDanmakuSupported()
  const away = useHostAway() !== null
  const previewRef = useRef<DanmakuStageHandle>(null)
  const bankRef = useRef(new LocalDanmakuBank())
  const lastSkinRef = useRef<DanmakuItemSkin | null>(null)
  const seqRef = useRef(0)
  const [corpus, setCorpus] = useState<DanmakuCorpusInfo | null>(null)
  const [corpusBusy, setCorpusBusy] = useState(false)

  const patch = useCallback<DanmakuPatch>((next) => {
    changeDanmaku(host, next)
  }, [host])

  const refreshCorpus = useCallback(async () => {
    if (!aiSupported) return
    setCorpusBusy(true)
    const info = await loadDanmakuCorpus(host, { limit: PREVIEW_CORPUS_LINES })
    if (info) {
      setCorpus(info)
      bankRef.current.replaceSavedCorpus(info.entries)
    }
    setCorpusBusy(false)
  }, [aiSupported, host])

  const clearCorpus = useCallback(async () => {
    if (!aiSupported) return
    setCorpusBusy(true)
    const info = await clearDanmakuCorpus(host, {})
    if (info) {
      setCorpus(info)
      bankRef.current.replaceSavedCorpus([])
    }
    setCorpusBusy(false)
  }, [aiSupported, host])

  const fireSample = useCallback((variant: DanmakuVariant) => {
    const stage = previewRef.current
    if (!stage) return
    const current = usePreferences.getState().danmaku
    const activity = sampleActivity()
    const recentDone = [t('Danmaku.previewSampleDone')]
    const draft = bankRef.current.pick(danmakuVoice(current), SAMPLE_KIND[variant], activity, locale, recentDone)
    const skin = pickDanmakuSkin(current.skin, lastSkinRef.current)
    lastSkinRef.current = skin
    const seq = ++seqRef.current
    const popAccent: 0 | 1 | 2 | 3 = variant !== 'chatter' ? 0 : seq % 3 === 0 ? 1 : seq % 3 === 1 ? 2 : 3
    const banner = variant === 'milestone' || variant === 'alert'
    const item: DanmakuRenderItem = {
      id: `preview-${seq}-${Date.now()}`,
      text: fillDanmakuLine(draft.template, activity, recentDone, locale),
      variant,
      tone: current.tone,
      skin,
      presentation: banner ? 'popup' : pickDanmakuPresentation(current.presentation, variant, seq, false, reducedRef.current),
      popAccent,
      spark: variant === 'spotlight' || banner || (variant === 'chatter' && popAccent === 2),
      badge: variant === 'milestone' ? t('Danmaku.badgeBackgroundDone') : draft.badge,
      agent: variant === 'progress' || banner ? activity.agent : undefined,
      sourceLabel: banner ? activity.title : undefined,
      jumpTarget: banner ? activity.target : undefined,
      ...(variant === 'alert' ? { awaitingKey: 'preview:task', queueMore: 1 } : {}),
      pinned: variant === 'milestone' ? 'top' : variant === 'alert' ? 'bottom' : null,
      createdAt: Date.now()
    }
    stage.push(item)
  }, [locale])

  useEffect(() => {
    void refreshCorpus()
  }, [refreshCorpus])

  useEffect(() => {
    const t1 = setTimeout(() => fireSample('progress'), 160)
    const t2 = setTimeout(() => fireSample('chatter'), 620)
    const t3 = setTimeout(() => fireSample('spotlight'), 1200)
    const interval = setInterval(() => {
      const variants: readonly DanmakuVariant[] = ['chatter', 'progress', 'highlight', 'spotlight']
      fireSample(variants[seqRef.current % variants.length] ?? 'chatter')
    }, 1850)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
      clearInterval(interval)
    }
  }, [fireSample])

  useEffect(() => {
    previewRef.current?.reskin(prefs.skin)
  }, [prefs.skin])

  const presentationRef = useRef(prefs.presentation)
  useEffect(() => {
    if (presentationRef.current === prefs.presentation) return
    presentationRef.current = prefs.presentation
    previewRef.current?.clear()
    const t1 = setTimeout(() => fireSample('progress'), 40)
    const t2 = setTimeout(() => fireSample('spotlight'), 320)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [fireSample, prefs.presentation])

  const areaLabel = prefs.areaPercent === 33
    ? t('Danmaku.areaThird')
    : t('Danmaku.areaValue', { percent: prefs.areaPercent })

  return (
    <>
      <section className="danmaku-preview-card" aria-label={t('Danmaku.previewTitle')}>
        <div className="danmaku-preview-head">
          <h3 className="danmaku-preview-title">
            <DanmakuIcon />
            {t('Danmaku.previewTitle')}
          </h3>
          <div className="danmaku-preview-actions">
            <button type="button" className="button ghost" onClick={() => fireSample('chatter')}>{t('Danmaku.previewChatter')}</button>
            <button type="button" className="button ghost" onClick={() => fireSample('progress')}>{t('Danmaku.previewProgress')}</button>
            <button type="button" className="button ghost" onClick={() => fireSample('highlight')}>{t('Danmaku.previewHighlight')}</button>
            <button type="button" className="button ghost" onClick={() => fireSample('spotlight')}>{t('Danmaku.previewSpotlight')}</button>
            <button type="button" className="button ghost" onClick={() => fireSample('milestone')}>{t('Danmaku.previewMilestone')}</button>
            <button type="button" className="button ghost" onClick={() => fireSample('alert')}>{t('Danmaku.previewAlert')}</button>
            <button type="button" className="button ghost" onClick={() => previewRef.current?.clear()}>{t('Danmaku.previewClear')}</button>
          </div>
        </div>
        <div className="danmaku-preview-canvas">
          <div className="danmaku-preview-backdrop" aria-hidden="true">
            <div className="danmaku-preview-line" style={{ width: '44%' }} />
            <div className="danmaku-preview-line" style={{ width: '68%' }} />
            <div className="danmaku-preview-code">
              <div className="danmaku-preview-line" style={{ width: '56%' }} />
              <div className="danmaku-preview-line" style={{ width: '78%' }} />
              <div className="danmaku-preview-line" style={{ width: '40%' }} />
            </div>
          </div>
          <div className="danmaku-preview-zone" style={{ height: `${prefs.areaPercent}%` }}>
            <span className="danmaku-preview-zone-tag">{areaLabel}</span>
          </div>
          <DanmakuStage
            ref={previewRef}
            areaPercent={prefs.areaPercent}
            maxVisible={prefs.maxVisible}
            fontSize={prefs.fontSize}
            sizePreset={prefs.sizePreset}
            opacity={prefs.opacity}
            speed={prefs.speed}
            reduced={reduced}
            contained
            onDismiss={() => {}}
          />
        </div>
      </section>

      <ThisComputersRows>
      <SettingsGroup>
        <SettingsRow
          label={t('Danmaku.enable')}
          description={t('Danmaku.enableDescription')}
          control={(labelId) => (
            <Toggle labelId={labelId} checked={prefs.enabled} onChange={(enabled) => patch({ enabled, paused: false })} />
          )}
        />
        <SettingsRow
          label={t('Danmaku.scope')}
          description={t('Danmaku.scopeDescription')}
          control={(labelId) => (
            <Segmented<DanmakuScope>
              labelId={labelId}
              value={prefs.scope}
              options={[
                { value: 'current', label: t('Danmaku.scopeCurrent') },
                { value: 'global', label: t('Danmaku.scopeGlobal') }
              ]}
              onChange={(scope) => patch({ scope })}
            />
          )}
        />
        <SettingsRow
          label={t('Danmaku.tone')}
          control={(labelId) => (
            <Segmented
              labelId={labelId}
              value={prefs.tone}
              options={[
                { value: 'roast', label: t('Danmaku.toneRoast') },
                { value: 'encourage', label: t('Danmaku.toneEncourage') },
                { value: 'custom', label: t('Danmaku.toneCustom') }
              ]}
              onChange={(tone) => {
                patch({ tone })
                setTimeout(() => fireSample('spotlight'), 60)
              }}
            />
          )}
        />
        {prefs.tone === 'custom' && (
          <div className="danmaku-custom-editor">
            <RowHeading><label className="settings-row-label" htmlFor="danmaku-custom-prompt">{t('Danmaku.customPrompt')}</label></RowHeading>
            <textarea
              id="danmaku-custom-prompt"
              className="input"
              maxLength={MAX_DANMAKU_CUSTOM_PROMPT}
              value={prefs.customPrompt}
              placeholder={t('Danmaku.customPromptPlaceholder')}
              onChange={(event) => patch({ customPrompt: event.target.value })}
            />
            <div className="danmaku-preset-row">
              <span className="danmaku-preset-label">{t('Danmaku.customPresets')}</span>
              {CUSTOM_PERSONA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="danmaku-preset-chip"
                  onClick={() => patch({ customPrompt: contentText(preset.prompt) })}
                >
                  {contentText(preset.label)}
                </button>
              ))}
            </div>
          </div>
        )}
      </SettingsGroup>

      <DanmakuDisplaySettings prefs={prefs} patch={patch} areaLabel={areaLabel} />
      </ThisComputersRows>
      <DanmakuAiSettings prefs={prefs} patch={patch} />
      {(aiSupported || away) && (
        <ChosenComputersRows>
          <DanmakuSavedLines corpus={corpus} busy={corpusBusy} onRefresh={() => void refreshCorpus()} onClear={() => void clearCorpus()} />
        </ChosenComputersRows>
      )}

      <div className="danmaku-footer-actions">
        <button
          type="button"
          className="button ghost"
          onClick={() => patch({ ...DEFAULT_DANMAKU_PREFERENCES, ...DEFAULT_DANMAKU_MODEL, enabled: prefs.enabled })}
        >
          {t('Danmaku.resetDefaults')}
        </button>
      </div>
    </>
  )
}
