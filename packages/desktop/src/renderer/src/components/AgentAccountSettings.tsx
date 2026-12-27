import { getLanguage, getLocale, t } from '../i18n'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AGENT_KINDS, DEFAULT_ACCOUNT, accountAuthState, accountUsage, accountsSupported, activeAccount, agentDescriptor, isAgentKind, type AccountCredits, type AccountKey, type AgentAccount, type AgentKind } from '@antumi/protocol'
import { activateAccount, addAccount, signInLink, useSignInLinkSupported, removeAccount, renameAccount, signOutAccount, useAccountSignOutSupported, setAccountAutoSwitch, setAccountCheckin, setAccountCheckinEnabled, setAccountCredits, setAccountKey, clearAccountCredits, beginAccountBrowserSignIn, accountBrowserSignInState, useAccountBrowserSignInEditions, setChatSettings, signInAccount, useAccountCheckinStatusSupported, useAccountCreditsSupported, useAccountNativeCheckinSupported, useAccountOwnCheckinSupported, useAccountKeysSupported, useCore, useHostKey } from '../core-store'
import { setSettingsOpen, showError, showTerminal } from '../window-store'
import { accountName, accountsOf } from '../agent-accounts'
import { filesHere } from '../desktop-bridge'
import { useHostPreferences } from '../host-preferences'
import { agentLabel } from '../labels'
import { useHostPlace } from '../host-place'
import { SettingsQuotaReadout } from './SettingsQuotaReadout'
import { AccountCheckinRow, NativeAccountCheckinRow } from './AccountCheckin'
import { accountDetail } from './AccountPicker'
import { SettingsEmptyState } from './SettingsEmptyState'
import { FIRST_LOOK_MS, SEARCH_MS, START as POLL_START, WATCH_MS, afterLook, type PollState } from './sign-in-link-poll'
import { ContextMenu, type MenuPoint } from './ContextMenu'
import { AgentIcon, MoreIcon, PersonIcon } from './icons'
import { SettingsGroup, SettingsRow, Toggle } from './SettingsControls'
import { WORKBUDDY_PLUGINS_TAB } from './WorkbuddyPlugins'
import { ChatPicker } from './ChatPicker'

function UsageSummary({ account }: { account: AgentAccount }) {
  const usage = useCore((s) => accountUsage(s.accountUsage, account.agent, account.id))
  // An agent whose usage core never reads (CodeBuddy's) has nothing to wait for.
  const read = useCore((s) => s.accountUsage.some((each) => each.agent === account.agent))
  if (!account.signedIn || (!usage && !read)) return null
  return <SettingsQuotaReadout usage={usage} />
}

// An API key and the edition it is for, with a name when adding: the key is sent once and never shown again.
function KeyForm({ agent, withLabel, edition: initial, submit, onCancel }: {
  agent: AgentKind
  withLabel: boolean
  edition?: string | null
  submit: (label: string | null, key: AccountKey) => Promise<boolean>
  onCancel: () => void
}) {
  const editions = agentDescriptor(agent, getLocale()).accountKeys?.editions ?? []
  const [label, setLabel] = useState('')
  const [edition, setEdition] = useState(initial ?? editions[0]?.id ?? '')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!apiKey.trim() || !edition || busy) return
    setBusy(true)
    try {
      if (await submit(label.trim() || null, { apiKey: apiKey.trim(), edition })) onCancel()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="chat-command-actions account-add account-key-form" onSubmit={(event) => void save(event)}>
      {withLabel && <input className="input" aria-label={t('AgentAccounts.namePlaceholder')} autoFocus value={label} maxLength={60} placeholder={t('AgentAccounts.namePlaceholder')} onChange={(event) => setLabel(event.target.value)} />}
      <ChatPicker label={t('AgentAccounts.edition')} value={edition} placeholder="" size="large" placement="below" onChange={setEdition}
        options={editions.map((each) => ({ value: each.id, label: each.label }))} />
      <input className="input mono" type="password" autoComplete="new-password" spellCheck={false} aria-label={t('AgentAccounts.apiKey')} placeholder={t('AgentAccounts.apiKey')} autoFocus={!withLabel} value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
      <button type="button" className="button ghost" onClick={onCancel}>{t('ChatCommandSettings.cancel')}</button>
      <button type="submit" className="button primary" disabled={busy || !apiKey.trim()}>{withLabel ? t('AgentAccounts.addKey') : t('FileEditor.save')}</button>
    </form>
  )
}

// The token and user id a credits-reading account is given, sent once and never shown again.
function CreditsForm({ submit, onCancel }: { submit: (credits: AccountCredits) => Promise<boolean>; onCancel: () => void }) {
  const at = useHostPlace()
  const [token, setToken] = useState('')
  const [userId, setUserId] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!token.trim() || !userId.trim() || busy) return
    setBusy(true)
    try {
      if (await submit({ token: token.trim(), userId: userId.trim() })) onCancel()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="chat-command-actions account-add account-key-form" onSubmit={(event) => void save(event)}>
      <input className="input mono" type="password" autoComplete="new-password" spellCheck={false} autoFocus aria-label={t('AgentAccounts.creditsToken')} placeholder={t('AgentAccounts.creditsToken')} value={token} onChange={(event) => setToken(event.target.value)} />
      <input className="input mono" autoComplete="off" spellCheck={false} aria-label={t('AgentAccounts.creditsUserId')} placeholder={t('AgentAccounts.creditsUserId')} value={userId} onChange={(event) => setUserId(event.target.value)} />
      <button type="button" className="button ghost" onClick={onCancel}>{t('ChatCommandSettings.cancel')}</button>
      <button type="submit" className="button primary" disabled={busy || !token.trim() || !userId.trim()}>{t('FileEditor.save')}</button>
      <p className="settings-row-description">{t('AgentAccounts.creditsHint', at)}</p>
    </form>
  )
}

// The browser sign-in as the service's own client does it: the page to open (or copy), and the wait until the user has finished there.
function BrowserSignIn({ agent, id, onClose }: { agent: AgentKind; id: string; onClose: () => void }) {
  const host = useHostKey()
  const [url, setUrl] = useState<string | null>(null)
  const [state, setState] = useState<{ state: string; error: string | null }>({ state: 'waiting', error: null })
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    void beginAccountBrowserSignIn(host, agent, id).then((page) => {
      if (stopped) return
      if (!page) { setState({ state: 'failed', error: '' }); return }
      setUrl(page)
      const look = async () => {
        const now = await accountBrowserSignInState(host, agent, id)
        if (stopped) return
        if (now) setState(now)
        if (!now || now.state === 'waiting') timer = setTimeout(() => void look(), 2000)
      }
      timer = setTimeout(() => void look(), 2000)
    })
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, [agent, id, host])
  return (
    <div className="account-sign-in-link">
      {url && state.state === 'waiting' && <>
        <a className="button" href={url} target="_blank" rel="noreferrer">{t('AgentAccounts.browserOpen')}</a>
        <button type="button" className="button ghost" onClick={() => void navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }, () => showError(t('fileActions.copyFailedTryAgain')))}>{copied ? t('AgentAccounts.signInLinkCopied') : t('AgentAccounts.browserCopy')}</button>
      </>}
      <span className="settings-row-description" role="status">
        {state.state === 'done' ? t('AgentAccounts.browserDone') : state.state === 'failed' ? t('AgentAccounts.browserFailed', { value1: state.error ?? '' }) : t('AgentAccounts.browserWaiting')}
      </span>
      <button type="button" className="button ghost" onClick={onClose}>{state.state === 'waiting' ? t('ChatCommandSettings.cancel') : t('AgentAccounts.browserClose')}</button>
      {/* An agent that reads credits signs in as its desktop app (WorkBuddy), which its note warns of; any other as its own CLI. */}
      <p className="settings-row-description">{agentDescriptor(agent).accountCredits ? t('AgentAccounts.browserNote') : t('AgentAccounts.browserNoteCli', { value1: agentLabel(agent) })}</p>
    </div>
  )
}

function AccountRow({ account, active, checkinEnabled }: { account: AgentAccount; active: boolean; checkinEnabled: boolean }) {
  const at = useHostPlace()
  const host = useHostKey()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [otherSignIn, setOtherSignIn] = useState(false)
  const signOutSupported = useAccountSignOutSupported()
  const [rekeying, setRekeying] = useState(false)
  const [givingCredits, setGivingCredits] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const browserEditions = useAccountBrowserSignInEditions(account.agent)
  const credits = agentDescriptor(account.agent).accountCredits
  const creditsSupported = useAccountCreditsSupported()
  const checkinSupported = useAccountCheckinStatusSupported()
  const takesCredits = Boolean(credits) && creditsSupported && Boolean(account.edition)
  const hasCheckin = takesCredits && (credits?.checkinEditions ?? []).includes(account.edition ?? '')
  const showsCheckin = hasCheckin && checkinSupported
  // An account that checks in with its own sign-in (TRAE's), at a site with a check-in, once the user turned its check-in on: the
  // user's own has the site its sign-in says, none until core has read it (or from an older core).
  const ownCheckinSupported = useAccountOwnCheckinSupported()
  const ownCheckin = agentDescriptor(account.agent, getLocale()).accountCheckin
  const signInCheckin = Boolean(ownCheckin) && ownCheckinSupported && checkinEnabled && account.signedIn && (account.site == null || (ownCheckin?.sites ?? []).includes(account.site))
  const [busy, setBusy] = useState(false)
  const own = account.id === DEFAULT_ACCOUNT
  const keyed = Boolean(account.edition)
  const authState = accountAuthState(account)
  const checking = authState === 'checking'
  const checkFailed = authState === 'failed'
  // A key account signs in again by being given a key.
  // An account of an agent that signs in in the browser signs in there; one that takes only keys is given a key.
  const inBrowser = keyed && browserEditions.includes(account.edition ?? '')
  const canSignOut = own && account.signedIn && signOutSupported && Boolean(agentDescriptor(account.agent).accountSignOut)
  const signOut = async () => {
    const after = await signOutAccount(host, account.agent, account.id)
    if (!after) return
    setSigningOut(false)
    setOtherSignIn(after.signedIn)
  }
  const signIn = () => inBrowser ? setBrowsing(true) : keyed ? setRekeying(true) : void act(() => signInAccount(host, account.agent, account.id))
  const detail = [accountDetail(account), account.plan].filter(Boolean).join(' · ')
  const trigger = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try { await action() } finally { setBusy(false) }
  }
  const rename = async (event: FormEvent) => {
    event.preventDefault()
    if (renaming === null) return
    await act(() => renameAccount(host, account.agent, account.id, renaming.trim() || null))
    setRenaming(null)
  }
  return (
    <article className="account-entry">
      <div className="account-entry-main">
        <div className="settings-row-text">
          <div className="agent-row-head">
            <span className="settings-row-label">{accountName(account, at)}</span>
            {active && <span className="agent-row-pill">{t('AgentAccounts.active')}</span>}
            <span className="environment-pill" data-level={authState === 'signed-in' ? 'ok' : checking ? 'muted' : 'warning'}>
              {t(authState === 'signed-in' ? 'InstalledAgentsSettings.signedIn' : checking ? 'InstalledAgentsSettings.signInChecking' : checkFailed ? 'InstalledAgentsSettings.signInCheckFailed' : 'InstalledAgentsSettings.notSignedIn')}
            </span>
          </div>
          {detail ? <p className="settings-row-description">{detail}</p> : null}

        </div>
        <div className="account-entry-actions">
          {checking ? null
            : !account.signedIn ? (own && credits ? null : <button type="button" className="button" disabled={busy} onClick={signIn}>{inBrowser ? t('AgentAccounts.browserSignIn') : keyed ? t('AgentAccounts.changeKey') : t('AgentAccounts.signIn')}</button>)
            : !active && <button type="button" className="button" disabled={busy} onClick={() => void act(() => activateAccount(host, account.agent, account.id))}>{t('AgentAccounts.makeActive')}</button>}
          <button type="button" className="icon-button" ref={trigger} disabled={busy} aria-label={t('SettingsPage.manageNamedAccount', { name: accountName(account, at) })} aria-haspopup="menu" aria-expanded={menu !== null} onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            setMenu(menu ? null : { x: box.right, y: box.bottom + 4 })
          }}><MoreIcon /></button>
          {menu && <ContextMenu at={menu} align="end" trigger={trigger.current} label={t('SettingsPage.manageNamedAccount', { name: accountName(account, at) })} onClose={closeMenu}>
            {account.signedIn && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); signIn() }}>{inBrowser ? t('AgentAccounts.browserSignInAgain') : keyed ? t('AgentAccounts.changeKey') : t('AgentAccounts.signInAgain')}</button>}
            <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setRenaming(account.label ?? '') }}>{t('AgentAccounts.rename')}</button>
            {inBrowser && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setRekeying(true) }}>{t('AgentAccounts.changeKey')}</button>}
            {takesCredits && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setGivingCredits(true) }}>{account.credits ? t('AgentAccounts.creditsChange') : t('AgentAccounts.creditsGive')}</button>}
            {takesCredits && account.credits && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); void act(() => clearAccountCredits(host, account.agent, account.id)) }}>{t('AgentAccounts.creditsRemove')}</button>}
            {canSignOut && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setOtherSignIn(false); setSigningOut(true) }}>{t('AgentAccounts.signOut')}</button>}
            {!own && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setRemoving(true) }}>{t('ChatCommandSettings.delete')}</button>}
          </ContextMenu>}
        </div>
      </div>
      {takesCredits && !account.credits
        ? (account.signedIn || showsCheckin) && <span className="settings-quota-note">{t(showsCheckin ? 'AgentAccounts.creditsNoneCheckin' : 'AgentAccounts.creditsNone')}</span>
        : <UsageSummary account={account} />}
      {((showsCheckin && account.credits) || signInCheckin) && <AccountCheckinRow key={account.creditsUpdatedAt} account={account} />}
      {((hasCheckin && account.credits) || signInCheckin) && <SettingsRow
        label={t('AgentAccounts.creditsCheckin')}
        description={signInCheckin && ownCheckin ? ownCheckin.hint : t('AgentAccounts.creditsCheckinHint')}
        control={(labelId) => <Toggle labelId={labelId} checked={Boolean(account.checkin)} disabled={busy} onChange={(on) => void act(() => setAccountCheckin(host, account.agent, account.id, on))} />}
      />}
      {account.signInUnreadable && <span className="settings-quota-note" role="alert">{t('AgentAccounts.signInUnreadable', { ...at, value1: agentLabel(account.agent) })}</span>}
      {account.loginNote === 'ended' && <span className="settings-quota-note" role="alert">{t('AgentAccounts.loginEnded')}</span>}
      {account.loginNote && account.loginNote !== 'ended' && <span className="settings-quota-note">{t('AgentAccounts.loginRenewFailed', { value1: account.loginNote })}</span>}
      {account.creditsFrom === 'browser' && !account.loginNote && <span className="settings-quota-note">{t('AgentAccounts.creditsFromBrowser')}</span>}
      {browsing && <BrowserSignIn agent={account.agent} id={account.id} onClose={() => setBrowsing(false)} />}
      {givingCredits && <CreditsForm submit={(given) => setAccountCredits(host, account.agent, account.id, given)} onCancel={() => setGivingCredits(false)} />}
      {rekeying && <KeyForm agent={account.agent} withLabel={false} edition={account.edition} submit={(_label, key) => setAccountKey(host, account.agent, account.id, key)} onCancel={() => setRekeying(false)} />}
      {renaming !== null && (
        <form className="chat-command-actions" onSubmit={(event) => void rename(event)}>
          <input className="input" aria-label={t('AgentAccounts.namePlaceholder')} autoFocus value={renaming} maxLength={60} placeholder={t('AgentAccounts.namePlaceholder')} onChange={(event) => setRenaming(event.target.value)} />
          <button type="button" className="button ghost" onClick={() => setRenaming(null)}>{t('ChatCommandSettings.cancel')}</button>
          <button type="submit" className="button primary" disabled={busy}>{t('FileEditor.save')}</button>
        </form>
      )}
      {signingOut && <div className="account-remove-confirm">
        <p>{t('AgentAccounts.signOutWarning')}</p>
        <button type="button" className="button" disabled={busy} onClick={() => void act(signOut)}>{t('AgentAccounts.signOutConfirm')}</button>
        <button type="button" className="button ghost" disabled={busy} onClick={() => setSigningOut(false)}>{t('ChatCommandSettings.cancel')}</button>
      </div>}
      {otherSignIn && account.signedIn && <p className="settings-note" role="status">{t('AgentAccounts.signOutOtherSignIn', { ...at, cli: agentDescriptor(account.agent).cli })}</p>}
      {removing && <div className="account-remove-confirm">
        <p>{t('AgentAccounts.removeWarning', at)}</p>
        <button type="button" className="button" disabled={busy} onClick={() => void act(() => removeAccount(host, account.agent, account.id))}>{t('McpSettingsSection.confirmDeletion')}</button>
        <button type="button" className="button ghost" disabled={busy} onClick={() => setRemoving(false)}>{t('ChatCommandSettings.cancel')}</button>
      </div>}
    </article>
  )
}

// Adding one signs it in right away: with an API key where the agent takes them, else in the
// terminal panel, which opens on it.
// An agent whose service has a sign-in in the browser (WorkBuddy, CodeBuddy): the account is added by its edition, then signed in
// there. Nobody is asked for an API key; one can still be added from the menu's key form, or here for an edition with no browser
// sign-in (CodeBuddy's iOA).
// The switch, off by default, before which nothing reads an agent's sign-ins for its check-in (descriptor accountCheckin).
function CheckinEnable({ agent, enabled }: { agent: AgentKind; enabled: boolean }) {
  const host = useHostKey()
  const own = agentDescriptor(agent, getLocale()).accountCheckin
  const supported = useAccountOwnCheckinSupported()
  const [busy, setBusy] = useState(false)
  if (!own || !supported) return null
  const change = async (next: boolean) => {
    setBusy(true)
    try { await setAccountCheckinEnabled(host, agent, next) } finally { setBusy(false) }
  }
  return <SettingsRow
    label={own.enable.label}
    description={own.enable.hint}
    control={(labelId) => <Toggle labelId={labelId} checked={enabled} disabled={busy} onChange={(next) => void change(next)} />}
  />
}

function AddBrowserAccount({ agent, browserEditions }: { agent: AgentKind; browserEditions: readonly string[] }) {
  const host = useHostKey()
  const all = agentDescriptor(agent, getLocale()).accountKeys?.editions ?? []
  const editions = all.filter((each) => browserEditions.includes(each.id))
  const keysSupported = useAccountKeysSupported()
  const keyOnly = keysSupported && all.some((each) => !browserEditions.includes(each.id))
  const [adding, setAdding] = useState(false)
  const [keying, setKeying] = useState(false)
  const [label, setLabel] = useState('')
  const [edition, setEdition] = useState(editions[0]?.id ?? '')
  const [signing, setSigning] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!edition || busy) return
    setBusy(true)
    try {
      const added = await addAccount(host, agent, label.trim() || null, undefined, undefined, edition)
      if (added) { setSigning(added.id); setAdding(false); setLabel('') }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="account-add-browser">
      {adding
        ? <form className="chat-command-actions account-add account-key-form" onSubmit={(event) => void add(event)}>
          <input className="input" aria-label={t('AgentAccounts.namePlaceholder')} autoFocus value={label} maxLength={60} placeholder={t('AgentAccounts.namePlaceholder')} onChange={(event) => setLabel(event.target.value)} />
          <ChatPicker label={t('AgentAccounts.edition')} value={edition} placeholder="" size="large" placement="below" onChange={setEdition}
        options={editions.map((each) => ({ value: each.id, label: each.label }))} />
          <button type="button" className="button ghost" onClick={() => setAdding(false)}>{t('ChatCommandSettings.cancel')}</button>
          <button type="submit" className="button primary" disabled={busy || !edition}>{t('AgentAccounts.browserSignIn')}</button>
        </form>
        : keying
          ? <KeyForm agent={agent} withLabel submit={async (label, key) => (await addAccount(host, agent, label, key)) !== null} onCancel={() => setKeying(false)} />
          : <div className="chat-command-actions account-add">
            <button type="button" className="button" onClick={() => setAdding(true)}>{t('AgentAccounts.add', { value1: agentLabel(agent) })}</button>
            {keyOnly && <button type="button" className="button ghost" onClick={() => setKeying(true)}>{t('AgentAccounts.addWithKey')}</button>}
          </div>}
      {signing && <BrowserSignIn agent={agent} id={signing} onClose={() => setSigning(null)} />}
    </div>
  )
}

function AddAccount({ agent }: { agent: AgentKind }) {
  const host = useHostKey()
  const keys = agentDescriptor(agent, getLocale()).accountKeys
  const keysSupported = useAccountKeysSupported()
  const browserEditions = useAccountBrowserSignInEditions(agent)
  const [adding, setAdding] = useState(false)
  if (keys && browserEditions.length) return <AddBrowserAccount agent={agent} browserEditions={browserEditions} />
  if (keys && keysSupported) {
    return adding
      ? <KeyForm agent={agent} withLabel submit={async (label, key) => (await addAccount(host, agent, label, key)) !== null} onCancel={() => setAdding(false)} />
      : <div className="chat-command-actions account-add"><button type="button" className="button" title={keys.hint} onClick={() => setAdding(true)}>{t('AgentAccounts.add', { value1: agentLabel(agent) })}</button></div>
  }
  // An older core adds none of an agent that takes only keys.
  if (keys?.only) return null
  return <TerminalAccount agent={agent} />
}

// The sign-in's web address as buttons, while the sign-in runs: the terminal prints it, but wrapped at its
// width and not to be clicked, so it is read from what was printed and offered here, to open or to copy (to
// open in a private window, since the browser's own window signs in the account it already holds). The same
// on every system: the browser is the system's own, and the copy goes to the system clipboard.
function SignInLink({ agent, id, onGone }: { agent: AgentKind; id: string; onGone?: () => void }) {
  const host = useHostKey()
  const supported = useSignInLinkSupported()
  const [url, setUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  // The rule for when to look again and when the buttons go is sign-in-link-poll.ts's.
  useEffect(() => {
    if (!supported) return
    let stopped = false
    let state: PollState = POLL_START
    let timer = setTimeout(() => void look(), FIRST_LOOK_MS)
    async function look() {
      const found = await signInLink(host, agent, id)
      if (stopped) return
      const step = afterLook(state, found)
      state = step.state
      setUrl(state.url)
      if (step.next === 'stop') { onGone?.(); return }
      timer = setTimeout(() => void look(), step.next === 'wait-long' ? WATCH_MS : SEARCH_MS)
    }
    return () => { stopped = true; clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported, agent, id, host])
  if (!supported || !url) return null
  return (
    <div className="account-sign-in-link">
      <a className="button" href={url} target="_blank" rel="noreferrer">{t('AgentAccounts.openSignInLink')}</a>
      <button type="button" className="button ghost" onClick={() => void navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }, () => showError(t('fileActions.copyFailedTryAgain')))}>
        {copied ? t('AgentAccounts.signInLinkCopied') : t('AgentAccounts.copySignInLink')}
      </button>
    </div>
  )
}

function NativeAccount({ agent, signedIn, account }: { agent: AgentKind; signedIn: boolean | null; account?: AgentAccount }) {
  const at = useHostPlace()
  const host = useHostKey()
  const [starting, setStarting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [terminalId, setTerminalId] = useState<string | null>(null)
  const [reloginCount, setReloginCount] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const terminal = useCore((s) => s.terminals.find((each) => each.id === terminalId))
  const signingIn = Boolean(terminal && !terminal.exited)
  const wasSigningIn = useRef(false)
  useEffect(() => {
    if (wasSigningIn.current && !signingIn) setReloginCount((count) => count + 1)
    wasSigningIn.current = signingIn
  }, [signingIn])
  const nativeCheckinSupported = useAccountNativeCheckinSupported()
  // While the account's own check runs or could not tell, what the environment check says stands, unknown included.
  const authState = account && accountAuthState(account)
  const effectiveSignedIn = !account || authState === 'checking' || authState === 'failed' ? signedIn : account.signedIn
  const summaryAccount: AgentAccount = account ?? { id: DEFAULT_ACCOUNT, agent, label: null, email: null, plan: null, signedIn: effectiveSignedIn === true, createdAt: 0 }
  const displayName = account ? accountName(account, at) : t('AgentAccounts.own', at)
  const hasMenu = Boolean(account) || (effectiveSignedIn === true && !signingIn)
  const login = async () => {
    setStarting(true)
    try {
      const started = await signInAccount(host, agent, DEFAULT_ACCOUNT)
      if (started) setTerminalId(started.id)
    } finally {
      setStarting(false)
    }
  }
  const rename = async (event: FormEvent) => {
    event.preventDefault()
    if (renaming === null) return
    setBusy(true)
    try {
      await renameAccount(host, agent, DEFAULT_ACCOUNT, renaming.trim() || null)
      setRenaming(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="account-agent-group" aria-label={agentLabel(agent)}>
      <header className="account-agent-heading">
        <h3><AgentIcon agent={agent} />{agentLabel(agent)}</h3>
      </header>
      <div className="settings-card">
        <article className="account-entry">
          <div className="account-entry-main">
            <div className="settings-row-text">
              <div className="agent-row-head">
                <span className="settings-row-label">{displayName}</span>
                <span className="environment-pill" data-level={effectiveSignedIn ? 'ok' : 'warning'} aria-live="polite">
                  {t(effectiveSignedIn === null ? 'InstalledAgentsSettings.signInUnknown' : effectiveSignedIn ? 'InstalledAgentsSettings.signedIn' : 'InstalledAgentsSettings.notSignedIn')}
                </span>
              </div>
              {summaryAccount.plan ? <p className="settings-row-description">{summaryAccount.plan}</p> : null}
            </div>
            <div className="account-entry-actions">
              {signingIn && terminal && <button type="button" className="button ghost" onClick={() => showTerminal(terminal.id)}>{t('AgentAccounts.signInTerminal')}</button>}
              {effectiveSignedIn !== true && !signingIn && <button type="button" className="button" disabled={starting} onClick={() => void login()}>
                {t(starting ? 'AgentAccounts.startingSignIn' : 'AgentAccounts.signIn')}
              </button>}
              {hasMenu && <>
                <button type="button" className="icon-button" ref={trigger} disabled={busy || starting} aria-label={t('SettingsPage.manageNamedAccount', { name: displayName })} aria-haspopup="menu" aria-expanded={menu !== null} onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect()
                  setMenu(menu ? null : { x: box.right, y: box.bottom + 4 })
                }}><MoreIcon /></button>
                {menu && <ContextMenu at={menu} align="end" trigger={trigger.current} label={t('SettingsPage.manageNamedAccount', { name: displayName })} onClose={closeMenu}>
                  {effectiveSignedIn === true && !signingIn && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); void login() }}>{t('AgentAccounts.signInAgain')}</button>}
                  {account && <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setRenaming(account.label ?? '') }}>{t('AgentAccounts.rename')}</button>}
                </ContextMenu>}
              </>}
            </div>
          </div>
          {effectiveSignedIn === true && <UsageSummary account={summaryAccount} />}
          {effectiveSignedIn === true && nativeCheckinSupported && <NativeAccountCheckinRow key={reloginCount} agent={agent} />}
          {renaming !== null && (
            <form className="chat-command-actions" onSubmit={(event) => void rename(event)}>
              <input className="input" aria-label={t('AgentAccounts.namePlaceholder')} autoFocus value={renaming} maxLength={60} placeholder={t('AgentAccounts.namePlaceholder')} onChange={(event) => setRenaming(event.target.value)} />
              <button type="button" className="button ghost" onClick={() => setRenaming(null)}>{t('ChatCommandSettings.cancel')}</button>
              <button type="submit" className="button primary" disabled={busy}>{t('FileEditor.save')}</button>
            </form>
          )}
          {signingIn && <>
            <p className="settings-note" role="status">{t('AgentAccounts.signInHint')}</p>
            <SignInLink agent={agent} id={DEFAULT_ACCOUNT} />
          </>}
        </article>
      </div>
    </section>
  )
}

// What the account is called where it is signed in to, in a browser: the service, not the command-line tool
// (TRAE CLI's accounts are TRAE accounts).
function accountServiceName(agent: AgentKind): string {
  return agentLabel(agent).replace(/\s+CLI$/i, '')
}

function TerminalAccount({ agent }: { agent: AgentKind }) {
  const host = useHostKey()
  // An agent with several sites to sign in at (TRAE's China and international ones) asks which; the
  // first is the default. A core that does not know sites ignores the choice.
  const sites = agentDescriptor(agent, getLocale()).accountSites ?? []
  const [site, setSite] = useState(sites[0]?.id ?? '')
  const [label, setLabel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [started, setStarted] = useState(false)
  // The account whose sign-in is running, whose address is offered as buttons.
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (label === null || busy) return
    setBusy(true)
    try {
      const added = await addAccount(host, agent, label.trim() || null, undefined, site || undefined)
      if (added?.signingIn) setSigningIn(added.id)
      setStarted(true)
      setLabel(null)
    } finally {
      setBusy(false)
    }
  }
  if (label === null) {
    return (
      <div className="chat-command-actions account-add">
        {started && <span className="settings-note">{t('AgentAccounts.signInHint')}</span>}
        {signingIn && <SignInLink agent={agent} id={signingIn} onGone={() => setSigningIn(null)} />}
        <button type="button" className="button" onClick={() => setLabel('')}>{t('AgentAccounts.add', { value1: agentLabel(agent) })}</button>
      </div>
    )
  }
  return (
    <form className="chat-command-actions account-add account-add-form" onSubmit={(event) => void add(event)}>
      <div className="account-add-fields">
      {sites.length > 1 && (
        <ChatPicker label={t('AgentAccounts.site')} value={site} placeholder="" size="large" placement="below" onChange={setSite}
          options={sites.map((each) => ({ value: each.id, label: each.label }))} />
      )}
      <input className="input" aria-label={t('AgentAccounts.namePlaceholder')} autoFocus value={label} maxLength={60} placeholder={t('AgentAccounts.namePlaceholder')} onChange={(event) => setLabel(event.target.value)} />
      <button type="button" className="button ghost" onClick={() => setLabel(null)}>{t('ChatCommandSettings.cancel')}</button>
      <button type="submit" className="button primary" disabled={busy}>{t('AgentAccounts.addAndSignIn')}</button>
      </div>
      {sites.length > 0 && <p className="settings-note account-add-note">{t('AgentAccounts.freshBrowserHint', { value1: accountServiceName(agent) })}</p>}
    </form>
  )
}

// Each agent's accounts, the one its next process starts on, and whether a usage limit moves it on.
export function AgentAccountSettings() {
  const at = useHostPlace()
  const host = useHostKey()
  const connected = useCore((s) => s.connection === 'connected')
  const accounts = useCore((s) => s.accounts)
  const environment = useCore((s) => s.environment)
  const loginPoints = useCore((s) => s.chatSettings?.raccoonLoginPoints)
  const disabled = useHostPreferences((s) => s.disabledAgents)
  if (!connected || !accounts || !environment) return <SettingsEmptyState icon={<PersonIcon />} title={connected ? t('SettingsPage.accountsLoading') : t('SettingsPage.accountsDisconnected')}>{connected ? t('SettingsPage.accountsLoadingHint') : t('ChatCommandSettings.connectToAntumiCoreToView')}</SettingsEmptyState>
  // Core supplies a default account even without a CLI; its account list also bounds older cores' support.
  const withAccounts = AGENT_KINDS.filter((agent) => accountsSupported(agent)
    && environment.checks.some((check) => check.tool === agent && check.status !== 'missing')
    && accounts.accounts.some((account) => account.agent === agent))
  const agents = withAccounts.filter((agent) => !disabled.includes(agent))
  const withNativeAccount = environment.checks.flatMap((check) => check.nativeAccountLogin && check.status === 'ok' && isAgentKind(check.tool) ? [{ agent: check.tool, signedIn: check.signedIn }] : [])
  const nativeAccounts = withNativeAccount.filter(({ agent }) => !disabled.includes(agent))
  const hidden = [...withAccounts, ...withNativeAccount.map(({ agent }) => agent)].filter((agent) => disabled.includes(agent))
  const hiddenNote = hidden.length > 0 && (
    <p className="settings-note">
      {t('SettingsPage.disabledAccountsHidden', { agents: new Intl.ListFormat(getLanguage(), { type: 'conjunction' }).format(hidden.map((agent) => agentLabel(agent))) })}
      <button type="button" className="button ghost" onClick={() => setSettingsOpen(true, 'agents')}>{t('SettingsPage.viewAgents')}</button>
    </p>
  )
  const pointsAgent = AGENT_KINDS.find((agent) => agentDescriptor(agent).desktopLoginPoints && !disabled.includes(agent)
    && environment.checks.some((check) => check.tool === agent && check.status !== 'missing'))
  const pointsAccount = pointsAgent && loginPoints !== undefined && (
    <section className="account-agent-group" aria-label={agentLabel(pointsAgent)}>
      <header className="account-agent-heading">
        <h3><AgentIcon agent={pointsAgent} />{agentLabel(pointsAgent)}</h3>
      </header>
      <div className="settings-card">
        <SettingsRow
          label={t('SettingsPage.raccoonLoginPoints')}
          description={t('SettingsPage.raccoonLoginPointsHint')}
          control={(labelId) => <Toggle labelId={labelId} checked={loginPoints} onChange={(next) => void setChatSettings(host, { raccoonLoginPoints: next })} />}
        />
      </div>
    </section>
  )
  // Where accounts sign in, which on a machine this one has no path to (a server) is not this
  // computer: said before there are any too.
  const serverNote = !filesHere(host) ? <p className="settings-note">{t(window.antumi?.web ? 'AgentAccounts.onWeb' : 'AgentAccounts.onServer')}</p> : null
  if (!agents.length && !nativeAccounts.length && !pointsAccount) return <>{serverNote}<SettingsEmptyState icon={<PersonIcon />} title={t('SettingsPage.noAccountAgents')} actions={<button type="button" className="button" onClick={() => setSettingsOpen(true, 'agents')}>{t('SettingsPage.viewAgents')}</button>}>{t('SettingsPage.noAccountAgentsHint')}</SettingsEmptyState>{hiddenNote}</>
  return (
    <div className="account-settings">
      {serverNote}
      {agents.length > 0 && <SettingsGroup>
        <SettingsRow
          label={t('AgentAccounts.autoSwitch')}
          description={t('AgentAccounts.autoSwitchDescription')}
          control={(labelId) => <Toggle labelId={labelId} checked={accounts.autoSwitch} onChange={(next) => void setAccountAutoSwitch(host, next)} />}
        />
      </SettingsGroup>}
      {agents.map((agent) => {
        const own = accountsOf(accounts, agent)
        const active = activeAccount(accounts, agent)
        const checkinEnabled = accounts.checkinAgents?.includes(agent) ?? false
        return <section key={agent} className="account-agent-group" aria-label={agentLabel(agent)}>
          <header className="account-agent-heading">
            <h3><AgentIcon agent={agent} />{agentLabel(agent)}<span>{t('SettingsPage.accountCount', { count: own.length })}</span></h3>
            <div className="chat-command-actions account-add">
              {agentDescriptor(agent).accountPlugins && <button type="button" className="button ghost" onClick={() => setSettingsOpen(true, WORKBUDDY_PLUGINS_TAB)}>{t('WorkbuddyPlugins.manage')}</button>}
              <AddAccount agent={agent} />
            </div>
          </header>
          <div className="settings-card">
            <CheckinEnable agent={agent} enabled={checkinEnabled} />
            {own.length ? own.sort((a, b) => Number(b.id === active) - Number(a.id === active)).map((account) => <AccountRow key={account.id} account={account} active={active === account.id} checkinEnabled={checkinEnabled} />)
              : <p className="settings-quota-note account-empty">{t('SettingsPage.accountEmptyHint')}</p>}
          </div>
        </section>
      })}
      {nativeAccounts.map(({ agent, signedIn }) => (
        <NativeAccount
          key={agent}
          agent={agent}
          signedIn={signedIn}
          account={accounts.accounts.find((each) => each.agent === agent && each.id === DEFAULT_ACCOUNT)}
        />
      ))}
      {pointsAccount}
      {hiddenNote}
      {agents.length > 0 && <p className="settings-note">{t('AgentAccounts.intro', at)}</p>}
    </div>
  )
}
