import type { TodoItem } from '@antumi/protocol'
import { t } from '../i18n'
import { ExternalIcon } from './icons'

// What a to-do carries beside its words, wherever it is listed: the page it is about, and whether
// it was handed over or its agent found it over.
export function TodoMarks({ item }: { item: TodoItem }) {
  const said = item.done ? item.doneBy === 'agent' && t('TodoMarks.doneByAgent') : item.handedAt !== undefined && t('TodoMarks.handedOver')
  return (
    <>
      {item.link && (
        <a className="todo-page" href={item.link} target="_blank" rel="noreferrer" aria-label={t('TodoMarks.openLink', { text: item.text })} title={item.link}><ExternalIcon /></a>
      )}
      {said && <span className="todo-mark">{said}</span>}
    </>
  )
}
