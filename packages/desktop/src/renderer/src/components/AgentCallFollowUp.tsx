import { useEffect, useId, useRef, useState } from 'react'
import { RpcError, type AgentCall } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { useCore } from '../core-store'
import { t } from '../i18n'
import { reasonText } from '../labels'
import { CloseIcon } from './icons'

const MAX_CHARS = 4000

export function useCallFollowUpSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-call-user-follow-up') ?? false)
}

// Why the member was not asked, in words for someone who still holds what they wrote.
export function followUpRefusal(error: unknown): string {
  if (error instanceof RpcError && error.reason) return reasonText(error.reason, error.message)
  return error instanceof Error ? error.message : String(error)
}

function FollowUpDialog({ call, onClose }: { call: AgentCall; onClose(): void }) {
  useOccludesBrowser()
  const rpc = useCore((s) => s.rpc)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const ask = async () => {
    if (!rpc || busy || !text.trim()) return
    setBusy(true)
    setRefused(null)
    try {
      await rpc.call('agentCalls.steer', { id: call.parentId, callId: call.id, text: text.trim(), by: 'user' })
      onClose()
    } catch (error) {
      setRefused(followUpRefusal(error))
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="modal delegation-dialog" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form className="modal-body" onSubmit={(event) => { event.preventDefault(); void ask() }}>
      <header className="modal-header"><h2 id={titleId}>{t('AgentCallFollowUp.title', { name: call.profile.name })}</h2><button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} disabled={busy} onClick={onClose}><CloseIcon /></button></header>
      <p className="delegation-hint muted">{t('AgentCallFollowUp.hint')}</p>
      <textarea className="input" autoFocus rows={3} maxLength={MAX_CHARS} aria-label={t('AgentCallFollowUp.ask')} placeholder={t('AgentCallFollowUp.placeholder')} value={text} disabled={busy}
        onChange={(event) => { setText(event.target.value); setRefused(null) }}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void ask() } }} />
      {refused && <p className="modal-error" role="alert">{refused}</p>}
      <footer className="modal-footer">
        <button type="button" className="button ghost" disabled={busy} onClick={onClose}>{t('ChatCommandSettings.cancel')}</button>
        <button type="submit" className="button primary" disabled={busy || !text.trim()}>{t('AgentCallFollowUp.send')}</button>
      </footer>
    </form>
  </dialog>
}

// The user asks a member that is done for more on the same thing, from where its card is: by the
// rules its caller asks by, the result coming back to the caller as ever.
export function AgentCallFollowUp({ call }: { call: AgentCall }) {
  const supported = useCallFollowUpSupported()
  const [open, setOpen] = useState(false)
  if (!supported || call.state !== 'completed') return null
  return <>
    <button type="button" className="link-button" onClick={() => setOpen(true)}>{t('AgentCallFollowUp.ask')}</button>
    {open && <FollowUpDialog call={call} onClose={() => setOpen(false)} />}
  </>
}
