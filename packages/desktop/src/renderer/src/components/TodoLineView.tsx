import { createContext, useContext, useState } from 'react'
import type { TodoItem } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { addQuote } from '../chat-quotes'
import { receiveTodos } from '../conversation-todos'
import { selectConversation, selectTask, showView, useHostKey, usePerform } from '../core-store'
import { useInterruptedHosts } from '../host-links'
import type { HostMarks } from '../host-marks'
import { t } from '../i18n'
import { todoKey, type TodoEntry, type TodoLine } from '../overview-todos'
import { labelValue } from '../text-punctuation'
import { handOver, useCanHandOver } from '../todo-hand-over'
import { setConversationInspectorOpen, setConversationInspectorTab, setInspectorOpen, setTaskInspectorTab } from '../window-store'
import { Mark, spokenMark } from './HostMark'
import { AgentIcon } from './icons'
import { TodoMarks } from './TodoMarks'

// Where a conversation's (or its task's) to-dos are: its chat, with the inspector on them.
export function openTodos(entry: Pick<TodoEntry, 'taskId' | 'conversationId'>): void {
  if (entry.taskId) {
    selectTask(entry.taskId)
    showView('chat')
    setInspectorOpen(true)
    setTaskInspectorTab('todos')
  } else {
    selectConversation(entry.conversationId)
    setConversationInspectorOpen(true)
    setConversationInspectorTab('todos')
  }
}

// How a line leaves for the chat it is about, where the page it is on has its own way out.
export type TodoExits = {
  // quote: what goes into that chat's input first, for its agent to take on.
  open(target: Pick<TodoEntry, 'taskId' | 'conversationId'>, quote?: { text: string; note: string }): void
  handOver(host: HostKey, conversationId: string, groupId: string, item: TodoItem): void
}
export const TodoExit = createContext<TodoExits>({
  open: (target, quote) => {
    if (quote) addQuote(target.conversationId, null, quote.text, quote.note)
    openTodos(target)
  },
  handOver: (...to) => void handOver(...to)
})

// Items checked off on this visit to the overview, kept on show (done) until the user leaves it.
export const KeepChecked = createContext<(itemId: string) => void>(() => {})

export type TodoBatchControl = {
  active: boolean
  busy: boolean
  selected: ReadonlySet<string>
  toggle: (key: string) => void
  toggleMany: (keys: readonly string[], checked: boolean) => void
}

const NO_BATCH: TodoBatchControl = { active: false, busy: false, selected: new Set(), toggle: () => {}, toggleMany: () => {} }

// One item: checked off here as in its conversation, and unchecked again while it is still on show;
// in batch mode, selects the item instead of submitting immediately. One its agent can take on is
// handed to it as the to-dos panel does, a quote waiting in that chat's input for the user to send.
export function TodoLineView({ entry, line, batch = NO_BATCH, markOf = () => null, showSource = false }: { entry: TodoEntry; line: TodoLine; batch?: TodoBatchControl; markOf?: HostMarks['row']; showSource?: boolean }) {
  const host = useHostKey()
  const interrupted = useInterruptedHosts()
  const perform = usePerform()
  const [busy, setBusy] = useState(false)
  const keep = useContext(KeepChecked)
  const exit = useContext(TodoExit)
  const { done } = line.item
  const { conversationId } = line
  const open = () => exit.open({ taskId: entry.taskId, conversationId })
  const itemKey = todoKey(conversationId, line.groupId, line.item.id)
  const picked = batch.active && !done && batch.selected.has(itemKey)
  const check = async () => {
    if (busy) return
    setBusy(true)
    keep(itemKey)
    const groups = await perform((rpc) => rpc.call('todos.check', { id: conversationId, groupId: line.groupId, itemId: line.item.id, done: !done }))
    if (groups) receiveTodos(conversationId, groups)
    setBusy(false)
  }
  const checkboxLabel = batch.active
    ? showSource
      ? picked ? t('OverviewView.deselectTodoItemFromSource', { value1: line.item.text, value2: entry.title }) : t('OverviewView.selectTodoItemFromSource', { value1: line.item.text, value2: entry.title })
      : picked ? t('OverviewView.deselectTodoItem', { value1: line.item.text }) : t('OverviewView.selectTodoItem', { value1: line.item.text })
    : showSource
      ? done ? t('OverviewView.markIncompleteFromSource', { value1: line.item.text, value2: entry.title }) : t('OverviewView.completeTodoItemFromSource', { value1: line.item.text, value2: entry.title })
      : labelValue(done ? t('OverviewView.markIncomplete') : t('ChatSubagents.done'), line.item.text)
  const canHandOver = useCanHandOver(line.item)
  const agentAction = !batch.active && canHandOver ? (
    <span className="overview-actions overview-secondary">
      <button type="button" className="button ghost" aria-label={labelValue(t('TodoMarks.handOver'), line.item.text)} data-tooltip={t('TodoMarks.handOverHint')}
        onClick={() => exit.handOver(host, conversationId, line.groupId, line.item)}>{t('TodoMarks.handOver')}</button>
    </span>
  ) : !batch.active && line.item.owner === 'agent' && !done && (
    <span className="overview-actions overview-secondary">
      <button type="button" className="button ghost" aria-label={t('OverviewView.assignToAgent_1297', { value1: line.item.text })} data-tooltip={t('OverviewView.openConversationAndPutThisInTheComposer')}
        onClick={() => exit.open({ taskId: entry.taskId, conversationId }, { text: line.item.text, note: t('OverviewView.pleaseHandleThisToDoAndMarkIt') })}>{t('OverviewView.assignToAgent')}</button>
    </span>
  )
  return (
    <li className={showSource ? 'overview-todo-line overview-todo-line-sourced' : 'overview-todo-line'} data-owner={line.item.owner} data-done={done || undefined} data-selected={picked || undefined}>
      <input
        type="checkbox"
        checked={batch.active ? picked : done}
        disabled={batch.active ? done || batch.busy : busy}
        aria-label={checkboxLabel}
        onChange={batch.active ? () => batch.toggle(itemKey) : () => void check()}
      />
      {showSource ? (
        <div className="overview-todo-body">
          <span className="overview-todo-main"><span className="overview-todo-text">{line.item.text}</span><TodoMarks item={line.item} /></span>
          <div className="overview-todo-source-row">
            <button
              type="button"
              className="overview-todo-source"
              aria-label={t('OverviewView.openSourceConversation', { value1: entry.title }) + spokenMark(host, markOf(host), interrupted(host))}
              title={t('OverviewView.openSourceConversation', { value1: entry.title })}
              onClick={open}
            >
              <span className="overview-todo-source-icon" aria-hidden="true"><AgentIcon agent={entry.agent} /></span>
              <span>{entry.title}</span>
            </button>
            <Mark mark={markOf(host)} interrupted={interrupted(host)} />
            <span className="overview-todo-group">{line.group}{line.note ? ` · ${line.note}` : ''}</span>
          </div>
        </div>
      ) : (
        <>
          <span className="overview-todo-text">{line.item.text}</span>
          <TodoMarks item={line.item} />
          <span className="overview-todo-group">{line.group}{line.note ? ` · ${line.note}` : ''}</span>
        </>
      )}
      {agentAction}
    </li>
  )
}
