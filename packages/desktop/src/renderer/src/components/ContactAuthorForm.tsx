import { useEffect, useId, useRef, useState } from 'react'
import { useOccludesBrowser } from '../browser-occlusion'
import { closeContactAuthor, useContactAuthor } from '../contact-author'
import { getLocale, t } from '../i18n'
import { supportReport } from '../support-report'
import wechatContact from '../assets/wechat-contact.jpg'
import { CloseIcon } from './icons'

export function ContactAuthorForm({ error }: { error: string }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const version = useContactAuthor((state) => state.version)
  const [copying, setCopying] = useState(false)
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  const report = supportReport(error, version, window.antumi?.platform ?? navigator.platform, getLocale())
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])
  const copy = async () => {
    setCopying(true)
    try { await navigator.clipboard.writeText(report); setCopied('done') }
    catch { setCopied('failed') }
    finally { setCopying(false) }
  }
  return <dialog ref={dialog} className="modal contact-author-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={(event) => { event.preventDefault(); closeContactAuthor() }}
    onClick={(event) => { if (event.target === event.currentTarget) closeContactAuthor() }}>
    <div className="modal-body">
      <header className="modal-header">
        <h2 id={titleId}>{t('ContactAuthor.title')}</h2>
        <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={closeContactAuthor}><CloseIcon /></button>
      </header>
      <p id={descriptionId} className="muted">{t('ContactAuthor.description')}</p>
      <img className="contact-author-qr" src={wechatContact} alt={t('SupportSettings.wechatQr')} width={240} height={240} />
      <details className="contact-author-report">
        <summary>{t('ContactAuthor.preview')}</summary>
        <p className="muted">{t('ContactAuthor.reportHint')}</p>
        <textarea className="input" readOnly aria-label={t('ContactAuthor.preview')} value={report} rows={6} />
      </details>
      <div className="contact-author-actions">
        <span role="status" className="muted">{copied === 'done' ? t('ContactAuthor.copied') : copied === 'failed' ? t('ContactAuthor.copyFailed') : ''}</span>
        <button type="button" className="button" disabled={copying} onClick={() => void copy()}>{t('ContactAuthor.copy')}</button>
      </div>
    </div>
  </dialog>
}
