import { useEffect, useRef, useState } from 'react'
import { MAX_MEMORY_HISTORY, type MemoryChange, type MemoryHistoryRecord } from '@antumi/protocol'
import { memoryHistoryDays, undoAgentMemory, useMemoryHistory } from '../agent-memories'
import { selectConversation, useCore } from '../core-store'
import { t } from '../i18n'
import { MEMORY_ORIGIN_LABEL, chatDayAndTime, timeOfDay } from '../labels'
import { useNow } from '../usage-format'

// What was done to an agent's memory, for the user to look back over and take back: each action one
// row, with whose doing it was and the entries' own words. core keeps it and holds every rule of an
// undo (agent-memory-history.ts in protocol).

const PAGE = 100
// An action on more entries than this (a clear, its undo) shows as many and offers the rest.
const SHOWN = 3

function ChangeText({ change: { before, after, waited }, projectName }: { change: MemoryChange; projectName: (project: string) => string }) {
  const project = (after ?? before)?.project ?? null
  return <p className="agent-memory-text" title={project === null ? t('AgentMemories.everywhere') : projectName(project)}>
    <span className="agent-memory-verb">{t(!before ? 'AgentMemories.added' : after ? 'AgentMemories.rewrote' : waited ? 'AgentMemories.waitsAgain' : 'AgentMemories.dropped')}</span>
    {before && after ? <><del>{before.text}</del> → {after.text}</> : (after ?? before)?.text}
  </p>
}

// The conversation it was done in, by name, to open.
function RecordSource({ conversationId }: { conversationId: string }) {
  const title = useCore((s) => s.conversations[conversationId]?.title ?? null)
  return title === null ? <span>{t('AgentMemories.sourceGone')}</span>
    : <button type="button" className="link-button agent-memory-conversation" title={title} onClick={() => selectConversation(conversationId)}>{title}</button>
}

function RecordRow({ record, now, projectName, busy, told, onUndo }: { record: MemoryHistoryRecord; now: number; projectName: (project: string) => string; busy: boolean; told: string | null; onUndo: () => void }) {
  const [whole, setWhole] = useState(false)
  const changes = whole ? record.changes : record.changes.slice(0, SHOWN)
  const rest = record.changes.length - changes.length
  return <li className="agent-memory" data-undone={record.undoneAt !== null || undefined}>
    <div className="agent-memory-body" tabIndex={-1} data-memory-record={record.id}>
      {changes.map((change, index) => <ChangeText key={index} change={change} projectName={projectName} />)}
      {rest > 0 && <button type="button" className="link-button agent-memory-rest" onClick={() => setWhole(true)}>{t('AgentMemories.showRest', { count: rest })}</button>}
      <p className="agent-memory-meta">
        <span>{record.kind === 'clear' ? t('AgentMemories.clear') : record.kind === 'undo' ? t('AgentMemories.undo') : MEMORY_ORIGIN_LABEL[record.origin]}</span>
        {record.source && <RecordSource conversationId={record.source.conversationId} />}
        {record.kind === 'accept' && <span>{t('AgentMemories.acceptedByYou')}</span>}
        <time dateTime={new Date(record.at).toISOString()} title={chatDayAndTime(record.at, now)}>{timeOfDay(record.at)}</time>
      </p>
      {told && <p className="agent-memory-held" role="status">{told}</p>}
    </div>
    <div className="agent-memory-actions">
      {record.undoneAt !== null ? <span className="agent-memory-group-meta">{t('AgentMemories.undone')}</span>
        : <button type="button" className="button ghost" disabled={busy} onClick={onUndo}>{t('AgentMemories.undo')}</button>}
    </div>
  </li>
}

// told: what to say on the row of the last undo, where not all of it was done.
export function MemoryHistoryList({ records, now, projectName, busy, told, onUndo }: { records: readonly MemoryHistoryRecord[]; now: number; projectName: (project: string) => string; busy: boolean; told: { id: number; text: string } | null; onUndo: (id: number) => void }) {
  if (records.length === 0) return <p className="agent-memories-empty">{t('AgentMemories.historyEmpty')}</p>
  return memoryHistoryDays(records, now).map((day) => <section key={day.label} className="agent-memory-group" aria-label={day.label}>
    <header><h4>{day.label}</h4></header>
    <ul>{day.records.map((record) => <RecordRow key={record.id} record={record} now={now} projectName={projectName} busy={busy} told={told?.id === record.id ? told.text : null} onUndo={() => onUndo(record.id)} />)}</ul>
  </section>)
}

// onKept: whether there is anything in it to clear.
export function AgentMemoryHistory({ profileId, projectName, onKept }: { profileId: string; projectName: (project: string) => string; onKept: (kept: boolean) => void }) {
  const rpc = useCore((s) => s.rpc)
  const now = useNow(60_000)
  const [limit, setLimit] = useState(PAGE)
  const { records, problem, retry } = useMemoryHistory(profileId, limit)
  const kept = records !== null && records.length > 0
  useEffect(() => onKept(kept), [kept, onKept])
  const [busy, setBusy] = useState(false)
  const [told, setTold] = useState<{ id: number; text: string } | null>(null)
  const view = useRef<HTMLDivElement>(null)
  const undo = async (id: number) => {
    if (busy) return
    setBusy(true)
    const { shortfall } = await undoAgentMemory(rpc, id)
    setBusy(false)
    setTold(shortfall === null ? null : { id, text: shortfall })
    // Its button goes with the undo: focus stays on the row, not lost to the page.
    requestAnimationFrame(() => view.current?.querySelector<HTMLElement>(`[data-memory-record="${id}"]`)?.focus())
  }
  if (!records) return problem
    ? <div className="agent-memories-empty agent-memories-failed" role="alert"><p>{t('AgentMemories.historyFailed', { reason: problem })}</p><button type="button" className="button" onClick={retry}>{t('PluginPage.retry')}</button></div>
    : <p className="agent-memories-empty muted">{t('DashboardPanel.loading')}</p>
  return <div ref={view} className="agent-memories-entries">
    <MemoryHistoryList records={records} now={now} projectName={projectName} busy={busy} told={told} onUndo={(id) => void undo(id)} />
    {records.length >= limit && limit < MAX_MEMORY_HISTORY && <button type="button" className="button ghost agent-memory-more" onClick={() => setLimit(MAX_MEMORY_HISTORY)}>{t('GitInspector.loadMore')}</button>}
  </div>
}
