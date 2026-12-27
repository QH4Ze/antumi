import { useId, useState } from 'react'
import { Check, Shuffle } from 'lucide'
import { badgeStyle, Glyph, symbols, TeamBadge } from './TeamBadge'
import { SquadCrest, type SquadBadge } from '@antumi/protocol'
import { badgeColors, badgeIcons, matteBadge, randomBadge } from '../squad-badge'
import { t } from '../i18n'
import { Segmented } from './SettingsControls'

const labels = {
  Rocket: () => t('SquadBadge.Rocket'),
  ShieldCheck: () => t('SquadBadge.ShieldCheck'),
  Orbit: () => t('SquadBadge.Orbit'),
  Zap: () => t('SquadBadge.Zap'),
  Mountain: () => t('SquadBadge.Mountain'),
  Telescope: () => t('SquadBadge.Telescope'),
  Gem: () => t('SquadBadge.Gem'),
  Blocks: () => t('SquadBadge.Blocks'),
  Compass: () => t('SquadBadge.Compass'),
  Bot: () => t('SquadBadge.Bot'),
  Feather: () => t('SquadBadge.Feather'),
  FlaskConical: () => t('SquadBadge.FlaskConical'),
  CodeXml: () => t('SquadBadge.CodeXml'),
  Cpu: () => t('SquadBadge.Cpu'),
  Layers: () => t('SquadBadge.Layers'),
  Coffee: () => t('SquadBadge.Coffee'),
  Sparkles: () => t('SquadBadge.Sparkles'),
  Globe: () => t('SquadBadge.Globe'),
  Fish: () => t('SquadBadge.Fish'),
  Waves: () => t('SquadBadge.Waves'),
  Anchor: () => t('SquadBadge.Anchor'),
  Crown: () => t('SquadBadge.Crown'),
  Flame: () => t('SquadBadge.Flame'),
  Leaf: () => t('SquadBadge.Leaf'),
  blue: () => t('SquadBadge.blue'),
  purple: () => t('SquadBadge.purple'),
  teal: () => t('SquadBadge.teal'),
  orange: () => t('SquadBadge.orange'),
  red: () => t('SquadBadge.red'),
  pink: () => t('SquadBadge.pink'),
  green: () => t('SquadBadge.green'),
  yellow: () => t('SquadBadge.yellow'),
}

export function SquadBadgePicker({ badge, initial, disabled, onChange, crests }: {
  crests: boolean
  badge: SquadBadge; initial: SquadBadge; disabled: boolean; onChange(badge: SquadBadge): void
}) {
  const id = useId()
  const [series, setSeries] = useState<'matte' | 'plain'>(badge.crest ? 'matte' : 'plain')
  const matte = crests && series === 'matte'
  const shuffle = () => onChange(randomBadge(badge, matte))
  const reset = () => {
    setSeries(initial.crest ? 'matte' : 'plain')
    onChange(initial)
  }
  return <span className="squad-badge-picker" style={badgeStyle(badge.color)}>
    <button className="squad-badge-trigger" type="button" popoverTarget={id} onClick={() => setSeries(badge.crest ? 'matte' : 'plain')} disabled={disabled} aria-label={t('SquadBadge.choose')} data-tooltip={t('SquadBadge.choose')}>
      <TeamBadge badge={badge} />
    </button>
    <button className="squad-badge-shuffle" type="button" onClick={() => onChange(randomBadge(badge))} disabled={disabled} aria-label={t('SquadBadge.shuffle')} data-tooltip={t('SquadBadge.shuffle')}><Glyph node={Shuffle} /></button>
    <span id={id} popover="auto" role="dialog" aria-label={t('SquadBadge.choose')} className="squad-badge-panel">
      {crests ? <>
        <span id={id + '-series'} className="visually-hidden">{t('SquadBadge.icon')}</span>
        <Segmented<'matte' | 'plain'> labelId={id + '-series'} value={series} onChange={setSeries} disabled={disabled} options={[
          { value: 'matte', label: t('SquadBadge.matte') }, { value: 'plain', label: t('SquadBadge.plain') }
        ]} />
      </> : <strong>{t('SquadBadge.icon')}</strong>}
      {matte ? <span className="squad-badge-options squad-crest-options">
        {SquadCrest.options.map((crest) => {
          const name = t('SquadBadge.crest', { crest })
          const choice = matteBadge(crest, badge.color)
          return <button key={crest} type="button" aria-label={name} title={name} disabled={disabled}
            aria-pressed={crest === badge.crest} onClick={() => onChange(choice)}><TeamBadge badge={choice} /></button>
        })}
      </span> :
      <span className="squad-badge-options">
        {badgeIcons.map((icon) => <button key={icon} type="button" aria-label={labels[icon]()} title={labels[icon]()} disabled={disabled}
          aria-pressed={!badge.crest && icon === badge.icon} onClick={() => onChange({ color: badge.color, icon })}><Glyph node={symbols[icon]} /></button>)}
      </span>}
      <strong>{t('SquadBadge.color')}</strong>
      <span className="squad-badge-options squad-badge-colors">
        {badgeColors.map((color) => <button key={color} type="button" aria-label={labels[color]()} title={labels[color]()} style={badgeStyle(color)} disabled={disabled}
          aria-pressed={color === badge.color} onClick={() => onChange({ ...badge, color })}>{color === badge.color && <Glyph node={Check} />}</button>)}
      </span>
      <span className="squad-badge-footer">
        <button type="button" className="link-button" onClick={shuffle} disabled={disabled}>{t('SquadBadge.shuffle')}</button>
        <button type="button" className="link-button" onClick={reset} disabled={disabled}>{t('SquadBadge.reset')}</button>
      </span>
    </span>
  </span>
}
