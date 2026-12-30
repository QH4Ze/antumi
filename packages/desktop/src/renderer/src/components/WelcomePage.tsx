import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { AGENT_KINDS, agentDescriptor, agentReadiness, agentSetupIdentity, type AgentKind, type AgentReadiness } from '@antumi/protocol'
import { closeBringOutcome, declineBringOver, useBringOver, useBringSources } from '../bring-over-controller'
import { closeTerminal, perform, refreshEnvironment, useCore, useHostKey } from '../core-store'
import { startFeatureTour } from '../feature-tour-controller'
import { openHostSettings } from '../front-host'
import { useHostPlace } from '../host-place'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { getLocale, localized, t } from '../i18n'
import { agentLabel } from '../labels'
import { usePreferences } from '../preferences'
import { useProviderProbes } from '../provider-probes'
import { useReducedMotion } from '../reduced-motion'
import { updateSetup } from '../setup-controller'
import { setupStep, usableAgents } from '../setup-progress'
import { useFirstThings } from '../use-first-things'
import { openOverview } from '../window-store'
import { BringOverButton, BringOverList, BringOverOutcome, bringOutcomeTitle } from './BringOver'
import { FirstThingsPanel } from './FirstThings'
import { AgentIcon, CheckIcon, ChevronDownIcon } from './icons'
import { SessionTerminal } from './SessionTerminal'
import { WelcomeScenery } from './WelcomeScenery'
import { WelcomeWaiting, type MarkPlaces, type WaitingFor } from './WelcomeWaiting'
import { terminalReady, typeIntoTerminal } from './terminal-surface'
import './welcome-page.css'

type Screen = 'agent' | 'bring' | 'start'

// The first launch, before the interface: an agent that works, the work the user already has, then
// one thing to do. What is already in place is not asked about.
export function WelcomePage() {
  const host = useHostKey()
  const at = useHostPlace()
  const places = useRef<MarkPlaces>(new Map())
  const progress = usePreferences((state) => state.setup)
  const connected = useCore((state) => state.connection === 'connected')
  const environment = useCore((state) => state.environment)
  const providers = useCore((state) => state.modelProviders)
  const disabled = useHostPreferences((state) => state.disabledAgents)
  const probes = useProviderProbes((state) => state.probes)
  const bringable = useBringSources(true)
  const { running: bringing, outcome } = useBringOver()
  const { things } = useFirstThings()
  // Back among the agents by choice, though one is ready.
  const [adding, setAdding] = useState(false)

  const situation = { environment, disabled, providers, probes, bring: bringable === null ? 'finding' as const : bringable.length > 0 ? 'offered' as const : 'none' as const }
  const step = connected ? setupStep(progress, situation) : 'waiting'
  const screen: Screen = step === 'waiting' || step === 'agent' || adding ? 'agent' : step === 'bring' ? 'bring' : 'start'
  const screens: Screen[] = ['agent', ...(outcome || progress.sessionChoice !== 'pending' || bringable === null || bringable.length > 0 ? ['bring' as const] : []), 'start']
  const ready = usableAgents(progress, situation)
  const waiting: WaitingFor | null = !connected ? 'connection' : step === 'waiting' ? 'agents' : screen === 'bring' && bringable === null ? 'work' : null
  const enter = () => {
    if (outcome) closeBringOutcome(host)
    updateSetup({ status: 'complete' })
    openOverview()
  }
  const leave = () => screen === 'start' ? enter() : updateSetup({ status: 'paused' })
  // What was brought over stays so while the user is back among the agents.
  const done = (each: Screen) => each !== screen && (each === 'bring' ? progress.sessionChoice !== 'pending' : each === 'agent')
  const label: Record<Screen, string> = { agent: t('Welcome.stepAgent'), bring: t('Welcome.stepBring'), start: t('Welcome.stepStart') }

  return (
    <main className="welcome">
      <WelcomeScenery />
      <header className="welcome-bar">
        <ol className="welcome-steps">
          {screens.map((each, index) => (
            <li key={each} aria-current={each === screen ? 'step' : undefined} data-done={done(each) || undefined}>
              <span className="welcome-step-mark" aria-hidden="true">{done(each) ? <CheckIcon /> : index + 1}</span>{label[each]}
            </li>
          ))}
        </ol>
        <button type="button" className="button ghost" title={t('Welcome.skipHint')} onClick={leave}>{t('Welcome.skip')}</button>
      </header>
      <div className="welcome-scroll">
        <div className="welcome-body" key={waiting ? `waiting-${screen}` : screen}>
          {waiting ? <WelcomeWaiting key={waiting} what={waiting} places={places} onSkip={leave} />
            : screen === 'agent' ? <Agents usable={ready} onNext={() => setAdding(false)} />
            : screen === 'bring' && bringable ? <>
              <Heading title={t('Welcome.bringTitle')} hint={t('BringOver.found', at)} />
              <div className="welcome-card"><BringOverList sources={bringable} /></div>
              <div className="welcome-actions">
                <BringOverButton sources={bringable} className="button primary" />
                {!bringing && <button type="button" className="button ghost" onClick={() => declineBringOver(host, bringable)}>{t('Welcome.decline')}</button>}
              </div>
            </> : <>
              <Heading title={t(things.length > 0 ? 'Welcome.startTitle' : 'Welcome.doneTitle')} hint={things.length > 0 ? t('Welcome.startHint') : null} />
              {things.length > 0 && <FirstThingsPanel things={things} guided={{ onStart: enter, onNeedAgent: () => setAdding(true) }} />}
              {outcome && <section className="welcome-resume">
                <header>
                  {outcome.recent.length > 0 && <h3>{t('Welcome.orResume')}</h3>}
                  <p className="welcome-outcome" role="status"><CheckIcon />{bringOutcomeTitle(outcome)}</p>
                </header>
                <div className="welcome-card"><BringOverOutcome outcome={outcome} onResume={enter} /></div>
              </section>}
              {things.length === 0 && <div className="welcome-actions"><button type="button" className="button primary" onClick={enter}>{t('Welcome.enter')}</button></div>}
            </>}
        </div>
      </div>
      {screen !== 'agent' && (
        <footer className="welcome-foot">
          {ready.length > 0 && <ReadyAgents agents={ready} places={places} />}
          <button type="button" className="button ghost" onClick={() => setAdding(true)}>{t('Welcome.addAnother')}</button>
          {screen === 'start' && <button type="button" className="button ghost" onClick={() => { enter(); startFeatureTour(host) }}>{t('Welcome.tour')}</button>}
        </footer>
      )}
    </main>
  )
}

function Heading({ title, hint }: { title: string; hint: string | null }) {
  return <div className="welcome-heading"><h1>{title}</h1>{hint && <p>{hint}</p>}</div>
}

// Those most people have, offered before the rest when nothing is installed.
const COMMON: readonly AgentKind[] = ['claude', 'codex']
const SHOWN = 4
const MARKS = 8

// Said for someone who has never seen this app; settings say more of the same.
const stateText = localized((): Record<Exclude<AgentReadiness['state'], 'unsupported'>, string> => ({
  ready: t('Welcome.state.ready'), 'needs-account': t('Welcome.state.needsAccount'), 'unknown-auth': t('Welcome.state.unknown'), 'authorize-on-use': t('Welcome.state.onUse'),
  'needs-provider': t('Welcome.state.needsProvider'), 'provider-failed': t('Welcome.state.providerFailed'), missing: t('Welcome.state.missing'), 'cli-missing': t('Welcome.state.cliMissing'),
  disabled: t('Welcome.state.disabled'), 'incompatible-version': t('Welcome.state.incompatible'), 'probe-failed': t('Welcome.state.notStarting'), 'needs-check': t('Welcome.state.notStarting'), checking: t('Welcome.checking')
}))

// By their marks alone: with several the names would fill the foot. A mark says its name when pointed at.
function ReadyAgents({ agents, places }: { agents: readonly AgentKind[]; places: RefObject<MarkPlaces> }) {
  const row = useRef<HTMLSpanElement>(null)
  const still = useReducedMotion()
  // Those looked for a moment ago come down from where they stood.
  useLayoutEffect(() => {
    const from = new Map(places.current)
    places.current.clear()
    if (still || from.size === 0) return
    for (const mark of row.current?.querySelectorAll<HTMLElement>('[data-agent]') ?? []) {
      const start = [...from].find(([agent]) => agent === mark.dataset.agent)?.[1]
      if (!start) continue
      const { left, top, width, height } = mark.getBoundingClientRect()
      mark.animate([{ transform: `translate(${start.x - left - width / 2}px, ${start.y - top - height / 2}px) scale(1.5)` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    }
  }, [])
  const names = (kinds: readonly AgentKind[]) => kinds.map(agentLabel).join(t('labels.listSeparator'))
  const more = agents.slice(MARKS)
  return (
    <span className="welcome-ready" ref={row}>
      <span aria-hidden="true">{stateText.ready}</span>
      <span className="visually-hidden">{t('Welcome.ready', { agents: names(agents) })}</span>
      {agents.slice(0, MARKS).map((kind) => <span key={kind} className="welcome-ready-mark" aria-hidden="true" data-agent={kind} data-tooltip={agentLabel(kind)} data-tooltip-side="top"><AgentIcon agent={kind} /></span>)}
      {more.length > 0 && <span aria-hidden="true" data-tooltip={names(more)} data-tooltip-side="top">+{more.length}</span>}
    </span>
  )
}

type Shell = { agent: AgentKind; id: string; installing: boolean }

function Agents({ usable, onNext }: { usable: readonly AgentKind[]; onNext: () => void }) {
  const host = useHostKey()
  const at = useHostPlace()
  const environment = useCore((state) => state.environment)
  const providers = useCore((state) => state.modelProviders)
  const terminals = useCore((state) => state.terminals)
  const disabled = useHostPreferences((state) => state.disabledAgents)
  const probes = useProviderProbes((state) => state.probes)
  const [shell, setShell] = useState<Shell | null>(null)
  const [help, setHelp] = useState<AgentKind | null>(null)
  const [all, setAll] = useState(false)
  const [checking, setChecking] = useState(false)
  const busy = useRef(false)
  const terminal = shell ? terminals.find((each) => each.id === shell.id) : undefined
  const ended = terminal?.exited === true

  const recheck = async () => {
    if (busy.current) return
    busy.current = true
    setChecking(true)
    try { await refreshEnvironment(host) } finally { busy.current = false; setChecking(false) }
  }
  // A sign-in ends in the browser or another terminal: coming back is when to look again.
  useEffect(() => {
    const back = () => void recheck()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [host])
  useEffect(() => { if (ended) void recheck() }, [ended])
  // A shell opened to sign in is done with here; an install goes on, in the terminal panel.
  const open = useRef<Shell | null>(null)
  open.current = shell
  useEffect(() => () => { if (open.current && !open.current.installing) closeTerminal(open.current.id) }, [])

  const close = () => {
    if (shell && !shell.installing) closeTerminal(shell.id)
    setShell(null)
  }
  // One that asks for a code is finished in the terminal, with no window to come back from.
  const done = () => { close(); void recheck() }
  const signIn = async (agent: AgentKind, command: string) => {
    close()
    const opened = await perform(host, (rpc) => rpc.call('terminals.open', {}))
    if (!opened) return
    setShell({ agent, id: opened.id, installing: false })
    if (await terminalReady(opened.sessionId)) typeIntoTerminal(opened.sessionId, command, true)
  }
  const install = async (agent: AgentKind) => {
    close()
    const opened = await perform(host, (rpc) => rpc.call('system.installAgentCli', { agent }))
    if (opened) setShell({ agent, id: opened.id, installing: true })
  }

  const rows = AGENT_KINDS.flatMap((kind) => {
    const readiness = agentReadiness(kind, environment, disabled, providers, probes)
    return readiness.state === 'unsupported' ? [] : [{ kind, readiness, missing: readiness.state === 'missing' || readiness.state === 'cli-missing' }]
  })
  const order = ({ kind, missing }: (typeof rows)[number]) => usable.includes(kind) ? 0 : !missing ? 1 : COMMON.includes(kind) ? 2 : 3
  rows.sort((a, b) => order(a) - order(b))
  const near = rows.filter((row) => order(row) < 3).slice(0, SHOWN)

  const action = (kind: AgentKind, readiness: AgentReadiness) => {
    if (usable.includes(kind)) return <span className="welcome-agent-ready"><CheckIcon />{stateText.ready}</span>
    const { signInCommand } = agentDescriptor(kind).environment
    const howTo = <button type="button" className="button" aria-expanded={help === kind} onClick={() => setHelp(help === kind ? null : kind)}>{t('Welcome.howTo')}</button>
    switch (readiness.state) {
      case 'missing': case 'cli-missing':
        return environment?.cliInstallations?.some((each) => each.agent === kind) ? <button type="button" className="button" onClick={() => void install(kind)}>{t('Welcome.install')}</button> : howTo
      case 'needs-account': case 'unknown-auth': case 'authorize-on-use': return <>
        {readiness.state === 'authorize-on-use' ? null : signInCommand ? <button type="button" className="button" onClick={() => void signIn(kind, signInCommand)}>{t('Welcome.signIn')}</button> : howTo}
        {readiness.state !== 'needs-account' && <button type="button" className="button" onClick={() => { updateSetup({ agent: kind, confirmed: agentSetupIdentity(kind, environment) }); onNext() }}>{t(readiness.state === 'unknown-auth' ? 'Welcome.signedIn' : 'SetupGuide.deferAuth')}</button>}
      </>
      case 'needs-provider': case 'provider-failed': return <button type="button" className="button" onClick={() => openHostSettings(host, 'model-providers')}>{t('Welcome.provider')}</button>
      case 'disabled': return <button type="button" className="button" onClick={() => setHostPreference(host, 'disabledAgents', disabled.filter((each) => each !== kind))}>{t('SetupGuide.enable')}</button>
      default: return <button type="button" className="button" onClick={() => openHostSettings(host, 'agents')}>{t('Welcome.fix')}</button>
    }
  }

  return (
    <>
      <Heading title={t(usable.length > 0 ? 'Welcome.anotherTitle' : 'Welcome.agentTitle')} hint={usable.length > 0 ? t('Welcome.anotherHint') : t('Welcome.agentHint', at)} />
      <ul className="welcome-card welcome-agents">
        {(all ? rows : near).map(({ kind, readiness, missing }) => {
          const { install: how, signIn: signInHow } = agentDescriptor(kind, getLocale()).environment
          return (
            <li key={kind} data-missing={missing || undefined}>
              <div className="welcome-agent">
                <AgentIcon agent={kind} />
                <span className="welcome-agent-name"><b>{agentLabel(kind)}</b>{readiness.state !== 'unsupported' && !usable.includes(kind) && <span>{stateText[readiness.state]}</span>}</span>
                <span className="welcome-agent-do">{action(kind, readiness)}</span>
              </div>
              {help === kind && <p className="welcome-agent-help">{missing ? how : signInHow}</p>}
              {shell?.agent === kind && terminal && <div className="welcome-terminal">
                <div className="welcome-terminal-head"><span>{t(shell.installing ? 'Welcome.terminalInstall' : 'Welcome.terminalSignIn', { agent: agentLabel(kind) })}</span>
                  <button type="button" className="button ghost" onClick={done}>{t('Welcome.closeTerminal')}</button></div>
                <SessionTerminal key={terminal.sessionId} sessionId={terminal.sessionId} />
              </div>}
            </li>
          )
        })}
        <li className="welcome-agents-foot">
          {!all && rows.length > near.length && <button type="button" className="button ghost" onClick={() => setAll(true)}>{t('Welcome.more', { count: rows.length - near.length })}<ChevronDownIcon /></button>}
          <button type="button" className="button ghost" disabled={checking} onClick={() => void recheck()}>{t(checking ? 'Welcome.checking' : 'Welcome.recheck')}</button>
        </li>
      </ul>
      {usable.length > 0 && <div className="welcome-actions"><button type="button" className="button primary" onClick={onNext}>{t('Welcome.next')}</button></div>}
    </>
  )
}
