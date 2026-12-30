import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { PluginInfo, PluginRun, PluginRunLog } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { elapsedText } from '../chat-tools'
import { usePerform } from '../core-store'
import { t } from '../i18n'
import { messageTime } from '../labels'
import { pluginName } from '../plugin-name'
import { runKind, runName } from '../plugin-runs-view'
import { ChevronRightIcon, CloseIcon, RefreshIcon } from './icons'

const OUTCOME = { failed: 'PluginRuns.failed', timeout: 'PluginRuns.timeout', cancelled: 'PluginRuns.cancelled' } as const

// What core remembers of a plugin's calls, asked for when this opens and on refresh, never on its own.
export function PluginRunsDialog({ plugin, onClose }: { plugin: PluginInfo; onClose: () => void }) {
  const perform = usePerform()
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [log, setLog] = useState<PluginRunLog | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close() }, [])
  const load = useCallback(async () => {
    setLoading(true)
    const read = await perform((rpc) => rpc.call('plugins.runs', { id: plugin.id }))
    if (read) setLog(read)
    setLoading(false)
  }, [plugin.id, perform])
  useEffect(() => { void load() }, [load])
  const refresh = loading ? t('PluginRuns.loading') : t('PluginRuns.refresh')

  return <dialog ref={dialog} className="modal plugin-settings-dialog plugin-runs-dialog" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose() }}>
    <div className="modal-body">
      <header className="modal-header">
        <h2 id={titleId}>{t('PluginRuns.title', { name: pluginName(plugin) })}</h2>
        <button type="button" className="icon-button" aria-label={refresh} data-tooltip={refresh} disabled={loading} aria-busy={loading} onClick={() => void load()}><RefreshIcon /></button>
        <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
      </header>
      {log ? <PluginRunList log={log} plugin={plugin} /> : <p className="muted" role="status">{loading ? t('PluginRuns.loading') : t('PluginRuns.loadFailed')}</p>}
    </div>
  </dialog>
}

export function PluginRunList({ log, plugin }: { log: PluginRunLog; plugin: PluginInfo }) {
  const { totals, runs, running } = log
  return <>
    {running && <div className="plugin-running">
      <div className="plugin-run"><span className="plugin-run-what">{t('PluginRuns.background')}</span><span className="plugin-tag">{t('PluginBackground.running')}</span>
        <span className="plugin-run-when">{running.memoryBytes !== undefined && <>{t('PluginRuns.memory', { size: String(Math.round(running.memoryBytes / 1024 / 1024)) })} · </>}{t('PluginRuns.since', { time: messageTime(running.at) })}</span></div>
      {running.output.length > 0 && <pre className="plugin-run-output" aria-label={t('PluginRuns.output')} tabIndex={0}>{running.output.join('\n')}</pre>}
    </div>}
    <p className="settings-note">{totals.runs === 0 ? !running && t('PluginRuns.none') : t('PluginRuns.totals', { runs: totals.runs, failures: totals.failures, time: elapsedText(totals.durationMs) })} {t('PluginRuns.kept')}</p>
    {runs.length > 0 && <ul className="plugin-runs">{runs.map((run, index) => <li key={`${run.at}-${runs.length - index}`}><Run run={run} plugin={plugin} /></li>)}</ul>}
  </>
}

function Run({ run, plugin }: { run: PluginRun; plugin: PluginInfo }) {
  const name = runName(run, plugin)
  const line = <>
    <span className="plugin-run-what">{runKind(run)}{name && <span className="plugin-run-name"> · {name}</span>}</span>
    {run.outcome !== 'ok' && <span className="plugin-tag" data-warn={run.outcome === 'cancelled' ? undefined : ''}>{t(OUTCOME[run.outcome])}</span>}
    <span className="plugin-run-when">{run.waitedMs !== undefined && <>{t('PluginRuns.waited', { time: elapsedText(run.waitedMs) })} · </>}{elapsedText(run.durationMs)} · {messageTime(run.at)}</span>
  </>
  if (!run.error && !run.output) return <div className="plugin-run">{line}</div>
  return <details>
    <summary className="plugin-run"><ChevronRightIcon />{line}</summary>
    {run.error && <p className="plugin-run-error">{run.error}</p>}
    {run.output && <pre className="plugin-run-output" aria-label={t('PluginRuns.output')} tabIndex={0}>{run.output.join('\n')}</pre>}
  </details>
}
