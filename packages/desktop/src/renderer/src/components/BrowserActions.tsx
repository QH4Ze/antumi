import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserCaptureMode, BrowserTab } from '@antumi/protocol'
import { browserConversationChoices, browserConversationTarget, browserQuoteText, focusBrowserComposer, sendBrowserContextToComposer, shownChoices } from '../browser-context'
import { useCore, useWindowAndCore, useHostKey, usePerform } from '../core-store'
import { useWindow } from '../window-store'
import { t } from '../i18n'
import { setPreference, usePreferences } from '../preferences'
import { CheckIcon, CodeIcon, QuoteIcon, RobotIcon } from './icons'
import { Popover } from './Popover'
import { Spinner } from './Spinner'
import { BrowserDiagnostics } from './BrowserDiagnostics'
import './browser-actions.css'

export function BrowserCaptureButton({ tab }: { tab: BrowserTab }) {
  const host = useHostKey()
  const perform = usePerform()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<BrowserCaptureMode | null>(null)
  const [done, setDone] = useState(false)
  const includeStyles = usePreferences((state) => state.browserCaptureStyles)
  const [added, setAdded] = useState(0)
  const active = useRef(false)
  const stopped = useRef(false)
  const close = useCallback(() => setOpen(false), [])
  const cancel = useCallback(() => { stopped.current = true; void perform((rpc) => rpc.call('browser.cancelCapture', { tabId: tab.id })) }, [tab.id, perform])
  useEffect(() => {
    if (!busy) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); cancel() } }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [busy, cancel])
  useEffect(() => () => { if (active.current) cancel() }, [cancel])
  useEffect(() => { if (done) { const timer = setTimeout(() => setDone(false), 1800); return () => clearTimeout(timer) } }, [done])
  const capture = async (mode: BrowserCaptureMode) => {
    close(); setBusy(mode); setAdded(0); active.current = true; stopped.current = false
    const swatch = document.createElement('span')
    swatch.style.color = 'var(--accent)'; document.body.append(swatch)
    const accent = getComputedStyle(swatch).color; swatch.remove()
    const note = mode === 'element' ? { placeholder: t('BrowserActions.elementNote'), add: t('BrowserActions.addElement') } : undefined
    let count = 0
    try {
      // One element after another, until the user is done.
      do {
        const context = await perform((rpc) => rpc.call('browser.capture', { tabId: tab.id, mode, accent, note }))
        if (!context) { if (mode === 'selection') useWindow.setState({ error: t('BrowserActions.noSelection') }); break }
        const text = browserQuoteText(mode, context, tab.id, { includeStyles: usePreferences.getState().browserCaptureStyles })
        if (!await sendBrowserContextToComposer(host, tab, text, context.image ? [context.image] : [], { quote: true, note: context.note, stay: mode === 'element' })) break
        setAdded(++count)
      } while (mode === 'element' && !stopped.current)
      if (count > 0) setDone(true)
      if (count > 0 && mode === 'element') focusBrowserComposer(host, tab)
    } finally { active.current = false; setBusy(null) }
  }
  return <>
    <span className="menu-anchor">
      <button type="button" className="tool-button" disabled={Boolean(busy) || tab.agentActing || tab.debugging} aria-label={t('BrowserActions.sendToChat')} data-tooltip={done ? t('BrowserActions.added') : t('BrowserActions.sendToChat')} aria-haspopup="dialog" aria-expanded={open} onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)}>{done ? <CheckIcon /> : busy ? <Spinner label={t('BrowserActions.capturing')} /> : <QuoteIcon />}</button>
      {open && <Popover label={t('BrowserActions.sendToChat')} onClose={close} align="end">
        <div className="menu-label">{t('BrowserActions.addContextHint')}</div>
        <button type="button" className="menu-item" onClick={() => void capture('page')}>{t('BrowserActions.capturePage')}</button>
        <button type="button" className="menu-item" onClick={() => void capture('region')}>{t('BrowserActions.captureRegion')}</button>
        <button type="button" className="menu-item" onClick={() => void capture('selection')}>{t('BrowserActions.captureSelection')}</button>
        <button type="button" className="menu-item" onClick={() => void capture('element')}>{t('BrowserActions.captureElement')}</button>
        <div className="menu-separator" role="separator" />
        <button type="button" role="menuitemcheckbox" aria-checked={includeStyles} className="menu-item" onClick={() => setPreference('browserCaptureStyles', !includeStyles)}>
          <span>{t('BrowserActions.includeStyles')}</span>
          <span className="menu-check">{includeStyles && <CheckIcon />}</span>
        </button>
      </Popover>}
      {done && <span className="visually-hidden" role="status">{t('BrowserActions.added')}</span>}
    </span>
    {(busy === 'element' || busy === 'region') && <div className="browser-capture-status" role="status"><span>{busy === 'region' ? t('BrowserActions.pickRegionHint') : added > 0 ? t('BrowserActions.pickedElements', { count: added }) : t('BrowserActions.pickElementHint')}</span><button type="button" className="button ghost" onClick={cancel}>{t(added > 0 ? 'BrowserActions.donePicking' : 'ChatCommandSettings.cancel')}</button></div>}
  </>
}

// Conversations the list shows at first, and how many more each 「显示更多」 adds. A list in the
// popover rather than a select: a native select's menu closes on every pick, 「显示更多」 too.
const CHOICES_PAGE = 15

export function BrowserShareButton({ tab }: { tab: BrowserTab }) {
  const perform = usePerform()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const conversations = useCore((state) => state.conversations)
  const tasks = useCore((state) => state.tasks)
  const current = useWindowAndCore((w, state) => browserConversationTarget(w, state, tab))
  const [target, setTarget] = useState(current ?? '')
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(CHOICES_PAGE)
  if (!tab.userOwned) return null
  const { shown: choices, more } = shownChoices(browserConversationChoices({ conversations, tasks }), count, target || null)
  const shared = tab.conversationId !== null
  const change = async (id: string | null) => {
    setBusy(true)
    const changed = await perform((rpc) => rpc.call('browser.shareTab', { tabId: tab.id, conversationId: id }))
    setBusy(false)
    if (changed) close()
  }
  return <span className="menu-anchor">
    <button type="button" className="tool-button browser-share-button" data-shared={shared || undefined} aria-pressed={shared} aria-label={t(shared ? 'BrowserActions.shared' : 'BrowserActions.share')} data-tooltip={shared ? t('BrowserActions.sharedWith', { name: conversations[tab.conversationId ?? '']?.title ?? t('BrowserPanel.conversation') }) : t('BrowserActions.share')} aria-haspopup="dialog" aria-expanded={open} onClick={() => { setTarget(current ?? ''); setCount(CHOICES_PAGE); setOpen(!open) }}><RobotIcon /></button>
    {open && <Popover label={t('BrowserActions.share')} onClose={close} align="end">
      <div className="browser-share-menu">
        <p className="menu-note">{t('BrowserActions.shareHint')}</p>
        <div className="browser-share-choices" role="radiogroup" aria-label={t('BrowserActions.chooseConversation')}>
          {choices.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked={item.id === target} className="menu-item browser-share-choice" title={item.title} disabled={busy} onClick={() => setTarget(item.id)}>
              <span className="browser-share-title">{item.title}</span>
              {item.id === target && <span className="menu-check"><CheckIcon /></span>}
            </button>
          ))}
          {more > 0 && <button type="button" className="menu-item browser-share-more" onClick={() => setCount(count + CHOICES_PAGE)}>{t('BrowserActions.moreConversations', { count: more })}</button>}
        </div>
        <div className="browser-dialog-actions">
          {shared && <button type="button" className="button" disabled={busy || tab.agentActing} onClick={() => void change(null)}>{t('BrowserActions.stopSharing')}</button>}
          <button type="button" className="button primary" disabled={!target || busy || tab.agentActing || target === tab.conversationId} onClick={() => void change(target)}>{t('BrowserActions.shareConfirm')}</button>
        </div>
      </div>
    </Popover>}
  </span>
}

export function BrowserDeveloperButton({ tab }: { tab: BrowserTab }) {
  const perform = usePerform()
  const [open, setOpen] = useState(false)
  const [diagnostics, setDiagnostics] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return <span className="menu-anchor">
    <button type="button" className="tool-button" aria-label={t('BrowserActions.developerTools')} data-tooltip={t('BrowserActions.developerTools')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><CodeIcon /></button>
    {open && <Popover label={t('BrowserActions.developerTools')} onClose={close} align="end">
      <button type="button" className="menu-item" onClick={() => { close(); setDiagnostics(true) }}>{t('BrowserActions.diagnostics')}</button>
      <button type="button" className="menu-item" disabled={tab.agentActing} onClick={() => { close(); void perform((rpc) => rpc.call('browser.devtools', { tabId: tab.id })) }}>{t(tab.debugging ? 'BrowserActions.closeDevtools' : 'BrowserActions.openDevtools')}</button>
    </Popover>}
    {diagnostics && <BrowserDiagnostics tab={tab} onClose={() => setDiagnostics(false)} />}
  </span>
}
