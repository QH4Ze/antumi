import { createElement, type CSSProperties } from 'react'
import { Rocket, ShieldCheck, Orbit, Zap, Mountain, Telescope, Gem, Blocks, Compass, Bot, Feather, FlaskConical, CodeXml, Cpu, Layers, Coffee, Sparkles, Globe, Fish, Waves, Anchor, Crown, Flame, Leaf, type IconNode } from 'lucide'
import type { Squad, SquadBadge } from '@antumi/protocol'
import { teamBadge } from '../squad-badge'
import { crestUri } from '../squad-crest'
import './team-badge.css'

export const symbols = { Rocket, ShieldCheck, Orbit, Zap, Mountain, Telescope, Gem, Blocks, Compass, Bot, Feather, FlaskConical, CodeXml, Cpu, Layers, Coffee, Sparkles, Globe, Fish, Waves, Anchor, Crown, Flame, Leaf }

export function Glyph({ node }: { node: IconNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {node.map(([tag, attrs], key) => createElement(tag, { ...attrs, key }))}
  </svg>
}

export function badgeStyle(color: SquadBadge['color']): CSSProperties & { '--team': string } {
  return { '--team': `var(--project-${color})` }
}

export function TeamBadge({ badge, small }: { badge: SquadBadge; small?: boolean }) {
  if (badge.crest) return <img className="squad-team-symbol squad-crest" data-small={small || undefined} alt="" draggable={false}
    src={crestUri(badge.crest, badge.color, small)} />
  return <span className="squad-team-symbol" data-small={small || undefined} style={badgeStyle(badge.color)} aria-hidden="true"><Glyph node={symbols[badge.icon]} /></span>
}

export function SquadMark({ squad }: { squad: Squad }) {
  return <TeamBadge badge={teamBadge(squad)} small />
}
