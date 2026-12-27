import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SquadBadge, SquadCrest } from '@antumi/protocol'
import { badgeColors, defaultBadge, matteBadge, randomBadge } from './squad-badge'
import { crestUri } from './squad-crest'
import { TeamBadge } from './components/TeamBadge'
import { SquadBadgePicker } from './components/SquadBadgePicker'

it('keeps plain defaults and shows only the original choices for older hosts', () => {
  const badge = defaultBadge('00000000')
  expect(badge).toEqual({ icon: 'Rocket', color: 'blue' })
  const picker = (crests: boolean) => renderToStaticMarkup(createElement(SquadBadgePicker, {
    badge, initial: badge, crests, disabled: false, onChange() {}
  }))
  expect(picker(false)).not.toContain('role="radiogroup"')
  expect(picker(true)).toContain('role="radiogroup"')
  expect(renderToStaticMarkup(createElement(TeamBadge, { badge }))).toContain('<svg')
  expect(randomBadge(badge).crest).toBeUndefined()
})

it('renders every crest in both sizes with a valid fallback and shuffles within the series', () => {
  const images = new Set<string>()
  for (const crest of SquadCrest.options) {
    for (const color of badgeColors) {
      const badge = matteBadge(crest, color)
      expect(SquadBadge.parse(badge)).toEqual(badge)
      expect(SquadBadge.parse({ icon: badge.icon, color })).toEqual({ icon: badge.icon, color })
      const next = randomBadge(badge)
      expect(next.crest).toBeDefined()
      expect(next.crest).not.toBe(crest)
      expect(next.color).not.toBe(color)
      for (const small of [false, true]) {
        const uri = crestUri(crest, color, small)
        expect(decodeURIComponent(uri)).not.toMatch(/undefined|NaN/)
        expect(renderToStaticMarkup(createElement(TeamBadge, { badge, small }))).toContain(uri)
        images.add(uri)
      }
    }
  }
  expect(images.size).toBe(18 * 8 * 2)
})
