import { useMemo, useState } from 'react'
import { t } from '../i18n'
import { replyChoices } from '../reply-choices'

const dismissed = new Set<string>()

export function ReplyChoices({ replyId, text, send }: {
  replyId: string
  text: string
  send: (answer: string) => Promise<boolean>
}) {
  const choices = useMemo(() => replyChoices(text), [text])
  const [closed, setClosed] = useState(() => dismissed.has(replyId))
  const [selected, select] = useState(-1)
  const [extra, setExtra] = useState('')
  const [busy, setBusy] = useState(false)
  if (!choices || closed) return null
  const { question, options } = choices
  const answer = (index: number) => [options[index], extra.trim()].filter(Boolean).join('\n')
  function close() {
    dismissed.add(replyId)
    setClosed(true)
  }
  async function submit(index: number) {
    if (busy || !answer(index)) return
    setBusy(true)
    try {
      if (await send(answer(index))) close()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="reply-choices" aria-label={question} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === 'Escape') close()
      else if (event.target instanceof HTMLInputElement) {
        if (event.key !== 'Enter') return
        void submit(selected)
      } else if (/^[1-8]$/.test(event.key) && Number(event.key) <= options.length) select(Number(event.key) - 1)
      else return
      event.preventDefault()
      event.stopPropagation()
    }}>
      <strong>{question}</strong>
      {options.map((option, index) => (
        <button key={index} type="button" className="button" disabled={busy} aria-pressed={selected === index}
          onClick={() => select(index)} onDoubleClick={() => void submit(index)}>
          {index + 1}. {option}
        </button>
      ))}
      <div>
        <input className="input" value={extra} disabled={busy} placeholder={t('ConversationChat.extraChoice')}
          aria-label={t('ConversationChat.extraChoice')} onChange={event => setExtra(event.target.value)} />
        <button type="button" className="button ghost" onClick={close}>{t('ConversationChat.skipChoice')}</button>
        <button type="button" className="button" disabled={busy || !answer(selected)} onClick={() => void submit(selected)}>{t('ConversationChat.sendChoice')}</button>
      </div>
    </section>
  )
}
