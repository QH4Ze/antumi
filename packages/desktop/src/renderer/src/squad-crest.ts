import type { SquadBadge, SquadCrest } from '@antumi/protocol'

// These colours belong to the SVG artwork, independent of the surrounding theme.
const pigments: Record<SquadBadge['color'], string> = {
  blue: '457ae4',
  purple: '885edb',
  teal: '169c99',
  orange: 'e67536',
  red: 'da5058',
  pink: 'd55490',
  green: '32a473',
  yellow: 'd59525'
}

const gold = 'url(#gold)'
const lit = 'url(#lit)'
const snow = '#f8fbff'
const ink = '{ink}'
const path = (d: string, fill = 'url(#ivory)') => `<path d="${d}" fill="${fill}"/>`
const line = (d: string, width = 4, color = '#f7fbff') =>
  `<path d="${d}" stroke="${color === gold ? '#ffde88' : color}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="${width}"/>`
const dot = (x: number, y: number, r: number, fill = 'url(#ivory)') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const ring = (r: number, width: number) =>
  `<circle cx="50" cy="49" r="${r}" fill="none" stroke="#fff" stroke-width="${width}"/>`
const rot = (part: string, angle: number) => `<g transform="rotate(${angle} 50 49)">${part}</g>`
const pair = (part: string) => part + `<g transform="translate(100 0) scale(-1 1)">${part}</g>`
const star = (x: number, y: number, r: number, fill = 'url(#ivory)') =>
  `<g transform="translate(${x} ${y}) scale(${r / 10})">${path('M0-11Q2-2 10 0Q2 2 0 11Q-2 2-10 0Q-2-2 0-11', fill)}</g>`

const [round, hex, shield] = [
  'M50 3A46 46 0 1 1 49.99 3Z',
  'M36 7Q50 0 64 7L82 17Q93 23 93 37V61Q93 75 82 81L64 91Q50 98 36 91L18 81Q7 75 7 61V37Q7 23 18 17Z',
  'M38 6Q50 2 62 6L82 13Q93 17 92 29L90 50Q88 77 59 92Q50 97 41 92Q12 77 10 50L8 29Q7 17 18 13Z'
] as const
const designs: Record<SquadCrest, { outline: string; mark: string; small?: string }> = {
  atom: {
    outline: round,
    mark:
      [0, 60, 120]
        .map((a) => rot('<ellipse cx="50" cy="49" rx="26" ry="10" stroke="#f3fcff" stroke-width="3.1" fill="none"/>', a))
        .join('') +
      dot(50, 49, 6, gold) +
      dot(76, 49, 3, gold),
    small:
      pair(rot('<ellipse cx="50" cy="49" rx="28" ry="12" fill="none" stroke="#fff" stroke-width="5"/>', 45)) +
      dot(50, 49, 6, gold)
  },
  eye: {
    outline: hex,
    mark:
      pair(path('M22 48L30 35L42 31L35 37Z', lit)) +
      path('M20 49Q50 17 80 49Q50 81 20 49Z') +
      dot(50, 49, 14, ink) +
      dot(50, 49, 10, lit) +
      dot(50, 49, 6, ink) +
      dot(54, 45, 3, snow) +
      path('M40 67L50 70L60 67L50 75Z', gold),
    small: path('M13 49Q50 6 87 49Q50 92 13 49Z') + dot(50, 49, 13, ink)
  },
  ship: {
    outline: shield,
    mark:
      pair(path('M45 45L30 58L28 69L45 61Z', lit)) +
      path('M50 19Q65 35 59 60H41Q35 35 50 19Z') +
      dot(50, 41, 6, ink) +
      dot(50, 41, 3.8, lit) +
      path('M44 63L50 78L56 63Z', gold) +
      star(68, 32, 5, gold)
  },
  gear: {
    outline: hex,
    mark:
      Array.from({ length: 8 }, (_, i) => rot(path('M44 31L46 23H54L56 31V35H44Z', snow), i * 45)).join('') +
      ring(16, 9) +
      dot(50, 49, 8, gold) +
      path('M46 43H54L57 49L54 55H46L43 49Z', ink)
  },
  code: { outline: shield, mark: line('M39 36L26 48L39 60M61 36L74 48L61 60', 5.8) + line('M55 30L45 66', 5, gold) },
  hive: {
    outline: hex,
    mark: (
      [
        [50, 34],
        [37, 57],
        [63, 57]
      ] as const
    )
      .map(
        ([x, y]) =>
          '<g transform="translate(' +
          x +
          ' ' +
          y +
          ')">' +
          path('M0-14L12-7V7L0 14L-12 7V-7Z') +
          path('M0-8L7-4V4L0 8L-7 4V-4Z', ink) +
          dot(0, 0, 4, lit) +
          '</g>'
      )
      .join('')
  },
  knight: {
    outline: shield,
    mark:
      path('M50 20L74 30V44Q74 62 50 76Q26 62 26 44V30Z') +
      path('M50 26L68 34V44Q68 58 50 69Q32 58 32 44V34Z', ink) +
      path('M46 30H54V40H65V47H54V61L50 66L46 61V47H35V40H46Z', gold)
  },
  eagle: {
    outline: round,
    mark:
      pair(path('M19 32L46 42L50 54L34 48Z') + path('M27 48L43 54Q31 61 27 48Z', gold) + path('M23 53L42 63L45 71L33 63Z', lit)) +
      path('M43 57L50 54L57 57L50 70Z', gold)
  },
  castle: {
    outline: hex,
    mark:
      path('M26 33H32V39H38V33H43V45H57V33H62V39H68V33H74V48L70 52V69H56V60A6 6 0 0 0 44 60V69H30V52L26 48Z') +
      path('M47 41V26L62 31L51 35V41Z', gold) +
      pair(path('M34 52H38V60H34Z', ink))
  },
  brush: {
    outline: round,
    mark:
      path('M34 52Q44 47 50 59Q49 74 24 70Q32 65 34 52Z', lit) +
      path('M40 46L64 24Q77 16 71 31L52 56Z') +
      line('M39 48L50 57', 4, gold) +
      star(32, 34, 8, gold) +
      star(66, 58, 6)
  },
  crystal: {
    outline: hex,
    mark:
      path('M50 20L70 38L66 61L50 77L30 57L30 37Z') +
      path('M50 20L58 39L50 77L66 61L70 38Z', lit) +
      path('M50 20L41 40L50 77L30 57L30 37Z', '{light}') +
      path('M41 40L58 39L50 77Z', snow) +
      path('M58 39L70 38L50 77Z', '{shade}') +
      star(69, 30, 8, gold)
  },
  spark: {
    outline: shield,
    mark:
      rot(pair(path('M50 49L26 25L45 36Z', lit) + path('M50 49L26 73L45 62Z', lit)), 0) +
      star(50, 48, 27, gold) +
      star(50, 48, 16) +
      star(70, 27, 6),
    small: star(50, 49, 29)
  },
  compass: {
    outline: round,
    mark: ring(22, 3.5) + rot(path('M50 18L61 49L50 80L39 49Z') + path('M50 18L61 49H39Z', gold) + dot(50, 49, 5, ink), 35)
  },
  planet: {
    outline: hex,
    mark:
      dot(50, 49, 21, lit) +
      rot(
        line('M29 46Q6 50 25 55Q50 61 75 55Q94 50 71 46', 8, ink) + line('M29 46Q6 50 25 55Q50 61 75 55Q94 50 71 46', 4, snow),
        -28
      ) +
      star(33, 30, 6, gold)
  },
  telescope: {
    outline: round,
    mark:
      line('M50 49L37 72M50 49L63 72', 4, snow) +
      rot(path('M23 44H38V54H23Z', gold) + path('M36 41H49V57H36ZM52 38H74V60H52Z') + path('M71 35H77V63H71Z', gold), -28) +
      dot(50, 54, 5, gold) +
      star(42, 28, 5)
  },
  crown: {
    outline: shield,
    mark:
      path('M25 35L39 45L50 25L61 45L75 35L68 60H32Z', gold) +
      line('M34 65H66', 5) +
      dot(50, 25, 4) +
      pair(dot(25, 35, 3.5)) +
      path('M50 42L56 50L50 57L44 50Z', ink)
  },
  phoenix: {
    outline: shield,
    mark:
      pair(path('M48 60L34 52L23 33L40 42L35 25L47 38Z', gold) + path('M46 65L32 60L24 50L43 58Z')) +
      path('M48 78L43 60L51 41L49 32L58 28L66 35L58 34L57 47L52 61L66 54L60 65Z') +
      path('M58 52L74 32L69 50Z', gold)
  },
  wings: {
    outline: hex,
    mark: pair(path('M40 41L17 34L24 45L39 49ZM38 52L26 49L33 58L40 59Z')) + path('M51 23L39 54H50L43 77L66 43H54L65 23Z', gold),
    small: path('M49 20L33 54H48L41 79L71 40H55L65 20Z', gold)
  }
}

const images = new Map<string, string>()
export function crestUri(crest: SquadCrest, tint: SquadBadge['color'], mini = false): string {
  const key = crest + '/' + tint + '/' + mini
  const known = images.get(key)
  if (known) return known
  const { outline, mark, small } = designs[crest]
  const color = pigments[tint]
  const channels = [0, 2, 4].map((index) => parseInt(color.slice(index, index + 2), 16))
  const mix = (to: number, t: number) =>
    '#' + channels.map((v) => Math.round(v * (1 - t) + to * t).toString(16).padStart(2, '0')).join('')
  const gradient = (id: string, ...list: string[]) =>
    `<linearGradient id="${id}" x1=".28" y1="0" x2=".68" y2="1">` +
    list.map((v, j) => `<stop offset="${j / (list.length - 1)}" stop-color="${v}"/>`).join('') +
    '</linearGradient>'
  const defs =
    gradient('ivory', '#fff', '#f3f7ff') +
    gradient('gold', '#fff2b8', '#ffcd68') +
    gradient('lit', mix(255, 0.85), mix(255, 0.48)) +
    gradient('rim', mix(255, 0.48), mix(255, 0.19), mix(0, 0.06)) +
    gradient('field', mix(255, 0.2), '#' + color, mix(0, 0.15)) +
    gradient('lip', mix(0, 0.13), mix(255, 0.37))
  const frame = (z: number, f: string, y = 0) =>
    '<g transform="translate(50 ' + (49 + y) + ') scale(' + z + ') translate(-50 -49)">' + path(outline, f) + '</g>'
  const logo = mini ? (small ?? mark) : mark
  const glyph = logo.replaceAll(ink, mix(0, 0.44)).replaceAll('{shade}', mix(0, 0.22)).replaceAll('{light}', mix(255, 0.56))
  const shadow = glyph.replace(/(fill|stroke)="(?!none)[^"]+"/g, '$1="' + mix(0, 0.51) + '"')
  const body =
    (mini
      ? frame(1, mix(0, 0.13))
      : frame(1, mix(0, 0.18), 1.7) + frame(1, 'url(#rim)') + frame(0.878, 'url(#lip)') + frame(0.844, 'url(#field)')) +
    '<g transform="translate(50 49) scale(' +
    (mini ? 1.18 : 1.04) +
    ') translate(-50 -49)">' +
    (mini ? '' : '<g transform="translate(0 1.6)" opacity=".33">' + shadow + '</g>') +
    glyph +
    '</g>'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="512" height="512"><defs>' +
    defs +
    '</defs>' +
    body +
    '</svg>'
  const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  images.set(key, uri)
  return uri
}
