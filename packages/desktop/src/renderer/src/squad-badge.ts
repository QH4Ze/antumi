import { SquadBadge, SquadCrest, type Squad } from '@antumi/protocol'

export const badgeIcons = SquadBadge.shape.icon.options
export const badgeColors = SquadBadge.shape.color.options

export function defaultBadge(id: string): SquadBadge {
  const index = Number.parseInt(id.slice(0, 8), 16) || 0
  return { icon: badgeIcons[index % badgeIcons.length]!, color: badgeColors[Math.floor(index / badgeIcons.length) % badgeColors.length]! }
}

export function teamBadge(squad: Squad): SquadBadge {
  return squad.badge ?? defaultBadge(squad.id)
}

function pick<T>(items: T[], previous?: T): T {
  const choices = items.filter((item) => item !== previous)
  return choices[Math.floor(Math.random() * choices.length)]!
}

const fallback: Record<SquadCrest, SquadBadge['icon']> = {
  atom: 'Orbit', eye: 'Bot', ship: 'Rocket',
  gear: 'Cpu', code: 'CodeXml', hive: 'Blocks',
  knight: 'ShieldCheck', eagle: 'Mountain', castle: 'Layers',
  brush: 'Feather', crystal: 'Gem', spark: 'Sparkles',
  compass: 'Compass', planet: 'Globe', telescope: 'Telescope',
  crown: 'Crown', phoenix: 'Flame', wings: 'Zap'
}

export function matteBadge(crest: SquadCrest, color: SquadBadge['color']): SquadBadge {
  return { crest, icon: fallback[crest], color }
}

export function randomBadge(previous?: SquadBadge, matte = Boolean(previous?.crest)): SquadBadge {
  if (matte) return matteBadge(pick(SquadCrest.options, previous?.crest), pick(badgeColors, previous?.color))
  return { icon: pick(badgeIcons, previous?.icon), color: pick(badgeColors, previous?.color) }
}
