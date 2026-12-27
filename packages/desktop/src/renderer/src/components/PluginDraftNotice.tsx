import { t } from '../i18n'
import type { PluginDraftHandle } from '../plugin-draft'
import { CloseIcon } from './icons'
import { Spinner } from './Spinner'
import './prompt-enhance.css'

// Under the input while a plugin rewrites it, and after: which one did, and the way back to the original.
export function PluginDraftNotice({ draft }: { draft: PluginDraftHandle }) {
  const { running, said, notice } = draft
  if (running !== null) return (
    <div className="chat-enhance-notice" role="status">
      <span className="chat-draft-running"><Spinner />{t('PluginCommands.running', { title: running })}</span>
    </div>
  )
  if (!said && !notice) return null
  return (
    <div className="chat-enhance-notice" data-tone={notice?.tone} role="status">
      <span className="chat-draft-said">
        {notice?.text ?? said}
        {!notice && <button type="button" className="link-button" onClick={draft.restore}>{t('PluginDraft.restore')}</button>}
      </span>
      <button type="button" className="chat-enhance-dismiss" aria-label={t('PromptEnhance.dismiss')} onClick={draft.dismiss}><CloseIcon /></button>
    </div>
  )
}
