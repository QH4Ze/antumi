import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { AGENT_KINDS, isAgentKind, type AgentKind } from '@antumi/protocol'
import { useHostPlace } from '../host-place'
import { t } from '../i18n'
import { AgentIcon } from './icons'
import { Spinner } from './Spinner'

export type WaitingFor = 'connection' | 'agents' | 'work'
// How long it has taken: past what it usually takes, then long enough to offer the way around it.
export type Patience = 'usual' | 'slow' | 'long'
// Where the marks stood as the wait ended, for those that are ready to go on from.
export type MarkPlaces = Map<AgentKind, { x: number; y: number }>

const SLOW_MS = 5_000
const LONG_MS = 10_000
// One row. It says that agents are being looked for, never which were found: the answer comes all at once.
const LOOKED_FOR = AGENT_KINDS.slice(0, 12)
// In step with welcome-page.css: the row shows after a second, and the light takes this long from mark to mark.
const APPEAR_S = 1
const PER_MARK_S = 0.12
const ROWS = [0, 1, 2]

export function WelcomeWaiting({ what, places, onSkip }: { what: WaitingFor; places: RefObject<MarkPlaces>; onSkip: () => void }) {
  const [patience, setPatience] = useState<Patience>('usual')
  useEffect(() => {
    const timers = [setTimeout(() => setPatience('slow'), SLOW_MS), setTimeout(() => setPatience('long'), LONG_MS)]
    return () => timers.forEach(clearTimeout)
  }, [])
  return <WaitingScreen what={what} patience={patience} places={places} onSkip={onSkip} />
}

export function WaitingScreen({ what, patience, places, onSkip }: { what: WaitingFor; patience: Patience; places?: RefObject<MarkPlaces>; onSkip: () => void }) {
  const at = useHostPlace()
  const line = patience === 'usual'
    ? what === 'connection' ? t('Welcome.connecting') : what === 'agents' ? t('Welcome.looking', at) : t('BringOver.finding', at)
    : t(what === 'connection' ? 'Welcome.connectingSlow' : what === 'agents' ? 'Welcome.lookingSlow' : 'Welcome.findingSlow')
  return (
    <div className="welcome-waiting">
      {/* Its room is there while connecting too, so the line stays where it is. */}
      {what !== 'work' && <div className="welcome-scan" aria-hidden="true">{what === 'agents' && <Scan places={places} />}</div>}
      <p className="welcome-waiting-line" role="status"><Spinner /><span key={line}>{line}</span></p>
      {what === 'work' && (
        <ul className="welcome-card welcome-placeholder" aria-hidden="true">
          {ROWS.map((row) => <li key={row} style={{ animationDelay: `${row * 0.16}s` }}><i /><span><b /><b /></span></li>)}
        </ul>
      )}
      <div className="welcome-waiting-skip">
        {patience === 'long' && <><span>{t('Welcome.skipHint')}</span><button type="button" className="button" onClick={onSkip}>{t('Welcome.skip')}</button></>}
      </div>
    </div>
  )
}

function Scan({ places }: { places: RefObject<MarkPlaces> | undefined }) {
  const row = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const shown = row.current
    return () => {
      // A wait too short to show the row leaves nothing to go on from.
      if (!shown || !places || Number(getComputedStyle(shown).opacity) < 0.5) return
      for (const mark of shown.querySelectorAll<HTMLElement>('[data-agent]')) {
        const { agent } = mark.dataset
        const { left, top, width, height } = mark.getBoundingClientRect()
        if (agent && isAgentKind(agent)) places.current.set(agent, { x: left + width / 2, y: top + height / 2 })
      }
    }
  }, [places])
  return (
    <div className="welcome-scan-row" ref={row}>
      <span className="welcome-scan-light" />
      {LOOKED_FOR.map((agent, index) => (
        <span key={agent} className="welcome-scan-mark" data-agent={agent} style={{ animationDelay: `${(APPEAR_S + index * PER_MARK_S).toFixed(2)}s` }}><AgentIcon agent={agent} /></span>
      ))}
    </div>
  )
}
