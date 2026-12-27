import { NamedTitle } from './HostPicker'
import { SupportActions } from './ContactAuthor'
import { t, tr, translated } from '../i18n'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { LoginPrompt } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { answerLogin, closeLogin, useCore, useHostKey } from '../core-store'
import { sourceProblemText } from '../labels'
import { ChatPicker } from './ChatPicker'

// One question of a sign-in flow. Keyed by prompt id, so each question starts empty.
function PromptForm({ prompt }: { prompt: LoginPrompt }) {
  const host = useHostKey()
  prompt = translated(prompt)
  const ids = useId()
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(prompt.defaultValue ?? prompt.options?.[0]?.value ?? '')

  useEffect(() => {
    (input.current ?? document.getElementById(`${ids}-answer`))?.focus()
  }, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void answerLogin(host, value)
  }

  // A label around a picker would press its button from anywhere on the field.
  const Field = prompt.kind === 'select' ? 'div' : 'label'

  return (
    <form className="login-form" onSubmit={submit}>
      {prompt.error && (
        <p className="modal-error" role="alert">
          {prompt.error}<SupportActions error={prompt.error} />
        </p>
      )}
      <Field className="modal-field" htmlFor={prompt.kind === 'select' ? undefined : `${ids}-answer`}>
        <span className="modal-label">{prompt.label}</span>
        {prompt.kind === 'select' ? (
          <ChatPicker id={`${ids}-answer`} label={prompt.label} value={value} placeholder="" size="field" placement="below" onChange={setValue}
            options={(prompt.options ?? []).map((option) => ({ value: option.value, label: translated(option).label }))} />
        ) : (
          <input
            id={`${ids}-answer`}
            ref={input}
            className={prompt.kind === 'secret' ? 'input modal-input mono' : 'input modal-input'}
            type={prompt.kind === 'secret' ? 'password' : 'text'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={prompt.placeholder}
            autoComplete={prompt.kind === 'secret' ? 'new-password' : 'off'}
            spellCheck={false}
          />
        )}
      </Field>
      {(prompt.hint || prompt.link) && (
        <p className="settings-field-hint">
          {prompt.hint}
          {prompt.link && (
            <>
              {' '}
              <a href={prompt.link.url} target="_blank" rel="noreferrer">
                {translated(prompt.link).label}
              </a>
            </>
          )}
        </p>
      )}
      <footer className="modal-footer">
        <button type="button" className="button ghost" onClick={() => closeLogin(host)}>{t('ChatCommandSettings.cancel')}</button>
        <button type="submit" className="button primary" disabled={value.trim() === ''}>{t('DiscussionView.continue')}</button>
      </footer>
    </form>
  )
}

// Renders whatever a source's sign-in flow asks, in the vocabulary every client shares.
export function SourceLoginDialog() {
  const host = useHostKey()
  useOccludesBrowser()
  const login = useCore((s) => s.login)
  const dialog = useRef<HTMLDialogElement>(null)
  const ids = useId()

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) {
      element.showModal()
    }
    return () => element?.close()
  }, [])

  if (!login) {
    return null
  }
  const { result, prompt, notices } = login

  return (
    <dialog
      ref={dialog}
      className="modal login-dialog"
      aria-labelledby={`${ids}-heading`}
      onCancel={(event) => {
        event.preventDefault()
        closeLogin(host)
      }}
    >
      <div className="modal-body">
        <header className="modal-header">
          <NamedTitle id={`${ids}-heading`}>{tr('SourceLoginDialog.signInTo', { value1: login.name })}</NamedTitle>
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={() => closeLogin(host)}>
            ×
          </button>
        </header>

        {notices.map((notice, index) => (
          <div key={index} className="login-notice">
            <p>{translated(notice).message}</p>
            {notice.code && (
              <div className="login-code">
                <code>{notice.code}</code>
                <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(notice.code ?? '').catch(() => {})}>{t('CopyButton.copy')}</button>
              </div>
            )}
            {notice.url && (
              <a href={notice.url} target="_blank" rel="noreferrer">
                {notice.url}
              </a>
            )}
          </div>
        ))}

        {result ? (
          <>
            <p className={result.problem ? 'modal-error' : 'login-success'} role="status">
              {result.problem ? t('SourceLoginDialog.signInFailed', { value1: sourceProblemText(result.problem) }) : t('SourceLoginDialog.signedIn', { value1: result.account ?? '' })}{result.problem && <SupportActions error={sourceProblemText(result.problem)} />}
            </p>
            <footer className="modal-footer">
              <button type="button" className="button primary" onClick={() => closeLogin(host)}>{t('ChatSubagents.done')}</button>
            </footer>
          </>
        ) : prompt ? (
          <PromptForm key={prompt.promptId} prompt={prompt.prompt} />
        ) : (
          <>
            <p className="muted" role="status">{t('SourceLoginDialog.connecting')}</p>
            <footer className="modal-footer">
              <button type="button" className="button ghost" onClick={() => closeLogin(host)}>{t('ChatCommandSettings.cancel')}</button>
            </footer>
          </>
        )}
      </div>
    </dialog>
  )
}
