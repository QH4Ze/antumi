import type { AgentProfileAvatar } from './agent-profile'

// AI bots and office workers share a 64×64 canvas and the same palette.
const INK = '#2b2433'

export const PALETTE = [
  { id: 'coral', base: '#ff7f73' },
  { id: 'tangerine', base: '#ffa148' },
  { id: 'honey', base: '#ffc93c' },
  { id: 'mint', base: '#4fcf9c' },
  { id: 'aqua', base: '#3fbde3' },
  { id: 'sky', base: '#6a95ff' },
  { id: 'lilac', base: '#ac85ff' },
  { id: 'rose', base: '#ff7fb2' }
] as const

type Shades = { light: string; base: string; dark: string }
type Mascot = { id: string; name: string; draw: (c: Shades) => string }
type Colour = { id: string; base: string }

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const mix = (hex: string, to: string, t: number) => {
  const target = channels(to)
  return '#' + channels(hex).map((v, i) => Math.round(v + ((target[i] ?? v) - v) * t).toString(16).padStart(2, '0')).join('')
}
const shades = (base: string): Shades => ({ light: mix(base, '#ffffff', 0.45), base, dark: mix(base, '#000000', 0.22) })

// Office workers: flat-vector busts on a round backdrop, drawn on a 200×200 sheet and scaled into
// the 64×64 face. The palette colour tints only the backdrop; the rest is the role's own.
// Written without destructuring or lookup tables so the HarmonyOS copy compiles as ArkTS.
const BLACK = '#1c1820'
const DARKBROWN = '#33241f'
const GREY = '#8d8f9a'

interface Person {
  id: string
  name: string
  skin: string // ivory | peach | fair | tan
  face: string // round | oval | square | heart | chubby
  eye: string // dot | soft | happy
  mouth: string // smile | grin | calm
  hair: string
  hairColour: string
  outfit: string // hoodie | shirt | blazer | sweater | vest | hivis
  a: string // the outfit's colour
  b: string // a hood's shade, a tie, the shirt under a blazer, a vest
  extra: string // drawn over the face, ';'-separated, each a name or name:colour
}

function personSkin(key: string): string[] {
  switch (key) {
    case 'ivory': return ['#f9dcc6', '#ebbc9f']
    case 'peach': return ['#f5d0b0', '#e2ac88']
    case 'tan': return ['#dca87c', '#c4875c']
    default: return ['#f1c4a0', '#dba17b']
  }
}

// Every jaw shares one top arc, so every hairstyle fits every face.
function personHead(face: string): string {
  const top = 'M62 90C62 66 80 48 100 48C120 48 138 66 138 90'
  switch (face) {
    case 'oval': return `${top}C138 118 120 138 100 138C80 138 62 118 62 90Z`
    case 'square': return `${top}L138 108C138 123 127 131 112 131L88 131C73 131 62 123 62 108Z`
    case 'heart': return `${top}C138 106 122 124 100 136C78 124 62 106 62 90Z`
    case 'chubby': return 'M60 90C60 66 80 48 100 48C120 48 140 66 140 90C144 114 124 131 100 131C76 131 56 114 60 90Z'
    default: return `${top}C138 112 122 130 100 130C78 130 62 112 62 90Z`
  }
}

const personBob = (c: string) => `<path d="M55 96C48 54 76 36 100 36C126 36 152 54 145 96C146 118 142 128 134 132L66 132C58 128 54 118 55 96Z" fill="${c}"/>`
const personBangs = (c: string) => `<path d="M59 96C52 52 78 38 100 38C122 38 148 52 141 96L139 76C122 70 78 70 61 76Z" fill="${c}"/>`

function personHairBack(style: string, c: string): string {
  switch (style) {
    case 'long': return `<path d="M56 92C50 52 76 34 100 34C126 34 150 52 144 92L150 150L50 150Z" fill="${c}"/>`
    case 'bob': return personBob(c)
    case 'bangsBob': return personBob(c)
    case 'bangsLong': return `<path d="M54 94C48 52 76 34 100 34C126 34 152 52 146 94L152 152L48 152Z" fill="${c}"/>`
    case 'bun': return `<circle cx="100" cy="34" r="15" fill="${c}"/>`
    case 'pony': return `<path d="M138 70C160 64 168 92 160 118C156 100 150 92 142 90Z" fill="${c}"/>`
    default: return ''
  }
}

function personHairFront(style: string, c: string): string {
  switch (style) {
    case 'side': return `<path d="M61 90C56 54 78 38 102 38C126 38 145 54 139 90C136 76 130 68 120 64C104 76 80 70 61 90Z" fill="${c}"/>`
    case 'buzz': return `<path d="M62 82C58 54 80 42 100 42C122 42 142 54 138 82C134 68 120 60 100 58C80 60 66 68 62 82Z" fill="${c}"/>`
    case 'part': return `<path d="M60 94C52 54 78 38 100 38C122 38 148 54 140 94C134 76 124 66 100 50C76 66 66 76 60 94Z" fill="${c}"/>`
    case 'slick': return `<path d="M61 86C58 54 80 40 102 40C126 40 143 54 139 86C132 68 118 60 98 60C82 62 68 72 61 86Z" fill="${c}"/>`
    case 'long': return `<path d="M61 90C60 58 78 44 100 44C122 44 140 58 139 90C130 74 118 64 100 62C82 64 70 74 61 90Z" fill="${c}"/>`
    case 'bob': return `<path d="M60 92C58 60 78 46 100 46C122 46 142 60 140 92C132 78 122 70 100 68C80 70 68 78 60 92Z" fill="${c}"/>`
    case 'bangsBob': return personBangs(c)
    case 'bangsLong': return personBangs(c)
    case 'bun': return `<path d="M61 90C56 56 78 42 100 42C124 42 144 56 139 90C132 74 120 64 100 62C80 64 68 74 61 90Z" fill="${c}"/>`
    case 'pony': return `<path d="M61 90C56 54 78 40 100 40C124 40 144 54 139 90C132 74 120 66 106 64C94 72 76 74 61 90Z" fill="${c}"/>`
    default: return `<path d="M61 88C57 54 78 40 100 40C124 40 144 54 139 88C133 74 124 66 108 64C96 72 76 74 61 88Z" fill="${c}"/>`
  }
}

function personFace(p: Person): string {
  let eyes = `<circle cx="85" cy="93" r="4.2" fill="${INK}"/><circle cx="115" cy="93" r="4.2" fill="${INK}"/><circle cx="86.4" cy="91.6" r="1.4" fill="#fff"/><circle cx="116.4" cy="91.6" r="1.4" fill="#fff"/>`
  if (p.eye === 'soft') eyes = `<ellipse cx="85" cy="94" rx="4.6" ry="3.5" fill="${INK}"/><ellipse cx="115" cy="94" rx="4.6" ry="3.5" fill="${INK}"/><circle cx="86.6" cy="92.8" r="1.2" fill="#fff"/><circle cx="116.6" cy="92.8" r="1.2" fill="#fff"/>`
  if (p.eye === 'happy') eyes = `<path d="M79 96Q85 88 91 96M109 96Q115 88 121 96" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`
  let mouth = `<path d="M90 108Q100 119 110 108" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`
  if (p.mouth === 'grin') mouth = `<path d="M88 108Q100 125 112 108Z" fill="${INK}"/><path d="M92 113Q100 119 108 113" fill="#ff8a9b"/>`
  if (p.mouth === 'calm') mouth = `<path d="M92 111Q100 116 108 111" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`
  return eyes +
    `<path d="M77 82Q85 78 93 82M107 82Q115 78 123 82" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" opacity=".7"/>` +
    `<ellipse cx="76" cy="105" rx="6" ry="3.6" fill="#ff7a8f" opacity=".3"/><ellipse cx="124" cy="105" rx="6" ry="3.6" fill="#ff7a8f" opacity=".3"/>` + mouth
}

const PERSON_BODY = 'M24 200C24 166 54 150 100 150C146 150 176 166 176 200Z'

function personOutfitUnder(p: Person): string {
  return p.outfit === 'hoodie' ? `<path d="M56 150C56 126 76 114 100 114C124 114 144 126 144 150Z" fill="${p.b}"/>` : ''
}

function personOutfitOver(p: Person): string {
  switch (p.outfit) {
    case 'hoodie': return `<path d="M80 150C84 164 116 164 120 150L114 140C108 150 92 150 86 140Z" fill="${p.b}"/><path d="M93 152V176M107 152V176" stroke="#fff" stroke-opacity=".85" stroke-width="3" stroke-linecap="round"/>`
    case 'shirt': return `<path d="M86 146L100 166L114 146L106 140H94Z" fill="#fff"/><path d="M80 148L100 172L86 142Z" fill="#e7ebf2"/><path d="M120 148L100 172L114 142Z" fill="#e7ebf2"/><path d="M95 160H105L108 190L100 198L92 190Z" fill="${p.b}"/><path d="M94 158H106L103 166H97Z" fill="${p.b}"/>`
    case 'blazer': return `<path d="M84 146L100 182L116 146L108 142H92Z" fill="${p.b}"/><path d="M78 148L98 196L72 200L40 200C44 176 60 160 78 148Z" fill="#000" fill-opacity=".14"/><path d="M122 148L102 196L128 200L160 200C156 176 140 160 122 148Z" fill="#000" fill-opacity=".14"/>`
    case 'sweater': return `<path d="M82 146C84 160 116 160 118 146L114 138H86Z" fill="${p.b}"/><path d="M30 186C60 176 140 176 170 186" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="4"/>`
    case 'vest': return `<path d="M64 158C72 152 84 150 90 150L100 190L110 150C116 150 128 152 136 158L146 200H54Z" fill="${p.b}"/><path d="M86 146L100 168L114 146L106 140H94Z" fill="#fff"/>`
    default: return `<path d="M86 146L100 164L114 146L106 140H94Z" fill="#fff" fill-opacity=".9"/><path d="M60 170H140M52 186H148" stroke="#e8edf5" stroke-width="7"/>`
  }
}

// A token is a name, or name:colour.
function personExtra(token: string): string {
  const at = token.indexOf(':')
  const name = at < 0 ? token : token.slice(0, at)
  const c = at < 0 ? '' : token.slice(at + 1)
  switch (name) {
    case 'specsR': return `<g fill="#fff" fill-opacity=".18" stroke="${INK}" stroke-width="3"><circle cx="85" cy="93" r="12"/><circle cx="115" cy="93" r="12"/></g><path d="M97 93H103M73 91L63 88M127 91L137 88" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`
    case 'specsS': return `<g fill="#fff" fill-opacity=".18" stroke="${INK}" stroke-width="3"><rect x="72" y="83" width="26" height="20" rx="6"/><rect x="102" y="83" width="26" height="20" rx="6"/></g><path d="M98 92H102M72 89L63 87M128 89L137 87" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`
    case 'phones': return `<path d="M59 94C54 40 146 40 141 94" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/><rect x="51" y="86" width="14" height="26" rx="7" fill="${c}"/><rect x="135" y="86" width="14" height="26" rx="7" fill="${c}"/>`
    case 'headset': return `<path d="M59 94C54 40 146 40 141 94" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/><rect x="51" y="86" width="14" height="24" rx="7" fill="${c}"/><rect x="135" y="86" width="14" height="24" rx="7" fill="${c}"/><path d="M141 106C142 124 128 126 112 118" fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round"/><circle cx="110" cy="117" r="4.5" fill="${c}"/>`
    case 'hardHat': return `<path d="M56 74C56 38 144 38 144 74Z" fill="#ffc83c"/><rect x="48" y="70" width="104" height="11" rx="5.5" fill="#f2ad12"/><rect x="92" y="38" width="16" height="32" fill="#f2ad12"/><path d="M70 56C76 50 84 46 94 44" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="3" stroke-linecap="round"/>`
    case 'beret': return `<ellipse cx="104" cy="52" rx="42" ry="17" transform="rotate(-8 104 52)" fill="${c}"/><circle cx="100" cy="34" r="4.5" fill="${c}"/>`
    case 'cap': return `<path d="M60 72C58 36 142 36 140 72Z" fill="${c}"/><path d="M56 72C80 62 120 62 144 72C130 82 70 82 56 72Z" fill="${c}"/><path d="M56 72C80 62 120 62 144 72" fill="none" stroke="#000" stroke-opacity=".15" stroke-width="3"/><circle cx="100" cy="42" r="3.6" fill="#000" fill-opacity=".2"/>`
    case 'scarf': return `<path d="M64 146C84 160 116 160 136 146L140 160C116 178 84 178 60 160Z" fill="${c}"/><path d="M118 158L128 196L110 192Z" fill="${c}"/>`
    case 'bow': return `<path d="M100 150L84 142V158ZM100 150L116 142V158Z" fill="${c}"/><circle cx="100" cy="150" r="4" fill="${c}"/>`
    case 'pen': return `<rect x="136" y="148" width="5" height="22" rx="2" transform="rotate(20 136 148)" fill="#4a7cff"/>`
    case 'lanyard': return `<path d="M90 148L100 190M110 148L100 190" stroke="${c}" stroke-width="4" stroke-linecap="round"/><rect x="88" y="186" width="24" height="16" rx="3" fill="#fff"/><rect x="92" y="190" width="9" height="3" rx="1.5" fill="${c}"/>`
    case 'temples': return `<path d="M62 84C62 92 62 96 64 100M138 84C138 92 138 96 136 100" stroke="${c}" stroke-width="4" stroke-linecap="round"/>`
    default: return ''
  }
}

function drawPerson(p: Person, c: Shades): string {
  const skin = personSkin(p.skin)
  const ear = p.face === 'chubby' ? 60 : 62
  const extra = p.extra === '' ? '' : p.extra.split(';').map(personExtra).join('')
  return `<g transform="translate(2 2) scale(.3)"><clipPath id="pc"><circle cx="100" cy="100" r="100"/></clipPath><g clip-path="url(#pc)">` +
    `<rect width="200" height="200" fill="${mix(c.base, '#ffffff', 0.8)}"/><circle cx="100" cy="210" r="96" fill="#fff" fill-opacity=".35"/>` +
    personHairBack(p.hair, p.hairColour) + personOutfitUnder(p) + `<path d="${PERSON_BODY}" fill="${p.a}"/>` +
    `<path d="M86 112H114V150C114 156 108 160 100 160C92 160 86 156 86 150Z" fill="${skin[0]}"/><path d="M86 128C94 136 106 136 114 128V138C106 146 94 146 86 138Z" fill="${skin[1]}"/>` +
    personOutfitOver(p) +
    `<circle cx="${ear}" cy="96" r="7.5" fill="${skin[0]}"/><circle cx="${200 - ear}" cy="96" r="7.5" fill="${skin[0]}"/>` +
    `<path d="${personHead(p.face)}" fill="${skin[0]}"/>` + personFace(p) + personHairFront(p.hair, p.hairColour) + extra +
    `</g></g>`
}

// Ids are stored in profiles: never rename one, only append.
const PERSONS: Person[] = [
  { id: 'engineer', name: '程序员', skin: 'ivory', face: 'oval', eye: 'soft', mouth: 'smile', hair: 'short', hairColour: BLACK, outfit: 'hoodie', a: '#6a7cff', b: '#4f60d8', extra: `phones:${BLACK};specsS` },
  { id: 'frontend', name: '前端工程师', skin: 'peach', face: 'heart', eye: 'dot', mouth: 'smile', hair: 'part', hairColour: BLACK, outfit: 'hoodie', a: '#3bb273', b: '#2a9560', extra: 'specsR' },
  { id: 'backend', name: '后端工程师', skin: 'fair', face: 'chubby', eye: 'soft', mouth: 'smile', hair: 'buzz', hairColour: BLACK, outfit: 'sweater', a: '#5f6b86', b: '#47516a', extra: 'specsS' },
  { id: 'algo', name: '算法工程师', skin: 'peach', face: 'oval', eye: 'soft', mouth: 'calm', hair: 'long', hairColour: BLACK, outfit: 'hoodie', a: '#a47cf0', b: '#855ed8', extra: 'specsR' },
  { id: 'devops', name: '运维', skin: 'tan', face: 'oval', eye: 'soft', mouth: 'calm', hair: 'short', hairColour: BLACK, outfit: 'hoodie', a: '#3a4a63', b: '#2a364a', extra: 'headset:#4fd1b8' },
  { id: 'qa', name: '测试', skin: 'ivory', face: 'round', eye: 'dot', mouth: 'smile', hair: 'bangsLong', hairColour: DARKBROWN, outfit: 'sweater', a: '#ff7a59', b: '#e25b3b', extra: 'specsS' },
  { id: 'pm', name: '产品经理', skin: 'peach', face: 'square', eye: 'dot', mouth: 'smile', hair: 'side', hairColour: BLACK, outfit: 'shirt', a: '#5db8a0', b: '#2f6f63', extra: 'specsR;lanyard:#2f6f63' },
  { id: 'pjm', name: '项目经理', skin: 'fair', face: 'square', eye: 'soft', mouth: 'calm', hair: 'side', hairColour: BLACK, outfit: 'vest', a: '#ffffff', b: '#4a6fa5', extra: 'lanyard:#4a6fa5' },
  { id: 'designer', name: '设计师', skin: 'ivory', face: 'heart', eye: 'happy', mouth: 'grin', hair: 'bob', hairColour: DARKBROWN, outfit: 'sweater', a: '#ff8aa8', b: '#f0698c', extra: 'beret:#7a5af0;scarf:#ffd24a' },
  { id: 'writer', name: '文案', skin: 'peach', face: 'round', eye: 'soft', mouth: 'smile', hair: 'bun', hairColour: BLACK, outfit: 'sweater', a: '#ffc93c', b: '#e8ac12', extra: 'pen' },
  { id: 'marketing', name: '市场', skin: 'ivory', face: 'heart', eye: 'happy', mouth: 'grin', hair: 'pony', hairColour: BLACK, outfit: 'blazer', a: '#34b3a8', b: '#ffffff', extra: '' },
  { id: 'ops', name: '运营', skin: 'fair', face: 'chubby', eye: 'happy', mouth: 'grin', hair: 'short', hairColour: BLACK, outfit: 'hoodie', a: '#2fb4e6', b: '#1f94c2', extra: 'cap:#ff7a6b' },
  { id: 'sales', name: '销售', skin: 'fair', face: 'chubby', eye: 'happy', mouth: 'grin', hair: 'part', hairColour: DARKBROWN, outfit: 'shirt', a: '#3bb273', b: '#ffd24a', extra: '' },
  { id: 'success', name: '客户成功', skin: 'ivory', face: 'oval', eye: 'happy', mouth: 'grin', hair: 'part', hairColour: BLACK, outfit: 'blazer', a: '#ff9f43', b: '#ffffff', extra: 'headset:#3b3550' },
  { id: 'support', name: '客服', skin: 'ivory', face: 'round', eye: 'happy', mouth: 'grin', hair: 'long', hairColour: BLACK, outfit: 'blazer', a: '#f2a24a', b: '#ffffff', extra: 'headset:#3b3550' },
  { id: 'hr', name: '人力资源', skin: 'fair', face: 'heart', eye: 'dot', mouth: 'grin', hair: 'long', hairColour: DARKBROWN, outfit: 'blazer', a: '#e8707a', b: '#ffffff', extra: 'lanyard:#e8707a' },
  { id: 'finance', name: '财务', skin: 'peach', face: 'oval', eye: 'soft', mouth: 'calm', hair: 'bob', hairColour: BLACK, outfit: 'vest', a: '#ffffff', b: '#3d7a58', extra: 'specsS;bow:#3d7a58' },
  { id: 'legal', name: '法务', skin: 'ivory', face: 'heart', eye: 'soft', mouth: 'calm', hair: 'bun', hairColour: BLACK, outfit: 'blazer', a: '#4a4670', b: '#f4f1ff', extra: 'specsR' },
  { id: 'assistant', name: '行政助理', skin: 'peach', face: 'round', eye: 'dot', mouth: 'smile', hair: 'bangsBob', hairColour: BLACK, outfit: 'sweater', a: '#b18cf0', b: '#8f68d8', extra: 'lanyard:#8f68d8' },
  { id: 'data', name: '数据分析', skin: 'ivory', face: 'oval', eye: 'soft', mouth: 'smile', hair: 'long', hairColour: BLACK, outfit: 'vest', a: '#e9f0ff', b: '#4a7cff', extra: 'specsR;pen' },
  { id: 'hardware', name: '硬件工程师', skin: 'tan', face: 'square', eye: 'dot', mouth: 'grin', hair: 'buzz', hairColour: BLACK, outfit: 'hivis', a: '#ff8a3d', b: '#ffffff', extra: 'hardHat' },
  { id: 'boss', name: '老板', skin: 'peach', face: 'square', eye: 'soft', mouth: 'smile', hair: 'slick', hairColour: BLACK, outfit: 'shirt', a: '#2e3550', b: '#c8402f', extra: '' },
  { id: 'architect', name: '架构师', skin: 'fair', face: 'square', eye: 'soft', mouth: 'calm', hair: 'slick', hairColour: GREY, outfit: 'vest', a: '#d9dde8', b: '#3a4259', extra: `specsR;temples:${GREY}` },
  { id: 'intern', name: '实习生', skin: 'ivory', face: 'chubby', eye: 'happy', mouth: 'grin', hair: 'pony', hairColour: BLACK, outfit: 'shirt', a: '#ffffff', b: '#ff7a6b', extra: '' }
]

const PEOPLE: Mascot[] = PERSONS.map((p: Person): Mascot => ({ id: p.id, name: p.name, draw: (c: Shades): string => drawPerson(p, c) }))

// Profiles store the original ids. Keep their order for faces derived from an agent id.
const shell = 'url(#b)'
const glass = '#141729'
const gold = '#ffcf55'
const circle = (x: number, y: number, r: number, fill: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const box = (x: number, y: number, w: number, h: number, r: number, fill: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`
const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`
const stroke = (d: string, width: number, color: string) =>
  `<path d="${d}" stroke="${color}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
const mirror = (part: string) => part + `<g transform="translate(64 0) scale(-1 1)">${part}</g>`
const sparkle = (x: number, color: string) =>
  shape(`M${x} 27q1 7 7 8q-6 1-7 8q-1-7-7-8q6-1 7-8`, color)

function bot(c: Shades, top: string, display: string, trim: string = ''): string {
  return top +
    mirror(box(2, 27, 10, 18, 5, c.dark) + box(3, 30, 2, 8, 1, c.light)) +
    box(6, 16, 52, 39, 17, shell) +
    stroke('M13 23Q16 19 24 19', 2, c.light) +
    box(10, 23, 44, 27, 13, c.light) + box(10, 22, 44, 27, 13, c.dark) +
    box(11, 23, 42, 24, 12, glass) + stroke('M16 29Q18 26 23 26', 1.6, '#40435b') +
    display + trim
}

const leftEye = (c: Shades) => box(21, 30, 6, 11, 3, c.light)

export const MASCOTS: readonly Mascot[] = [
  { id: 'mochi', name: '星轨', draw: (c: Shades) => bot(c,
    stroke('M11 36Q3 7 53 24', 3, c.dark), stroke('M21 38L27 32M37 32L43 38', 4, c.light),
    stroke('M6 46Q0 64 39 48Q65 37 57 26', 3, c.base) + shape('M53 7L55 13L61 15L55 17L53 23L51 17L45 15L51 13Z', gold)) },
  { id: 'drop', name: '巡检', draw: (c: Shades) => bot(c,
    box(25, 7, 14, 14, 7, shell) + box(28, 10, 3, 5, 1.5, '#fff'),
    leftEye(c) + stroke('M43 39L47 43', 3, c.light) + circle(39, 35, 7.5, c.light) + circle(39, 35, 5, glass)) },
  { id: 'kitten', name: '猫耳', draw: (c: Shades) => bot(c,
    mirror(shape('M7 30Q6 3 12 7L29 20Z', shell) + shape('M11 22L12 13L20 19Z', c.dark)),
    leftEye(c) + stroke('M43 31L36 35L43 39', 3.5, c.light)) },
  { id: 'bunny', name: '信标', draw: (c: Shades) => bot(c,
    mirror(box(16, 3, 9, 19, 4.5, shell)), stroke('M20 38L24 32L28 38M36 38L40 32L44 38', 3.5, c.light)) },
  { id: 'bear', name: '总管', draw: (c: Shades) => bot(c,
    box(16, 9, 32, 15, 7, shell), mirror(leftEye(c)), box(13, 15, 38, 5, 2.5, c.dark) + circle(32, 14, 3.5, gold)) },
  { id: 'penguin', name: '复核', draw: (c: Shades) => bot(c,
    stroke('M43 22L49 10', 3, c.dark) + circle(49, 10, 5, shell),
    leftEye(c) + stroke('M33 35L37 39L45 31', 3.5, c.light)) },
  { id: 'chick', name: '闪电', draw: (c: Shades) => bot(c,
    shape('M22 18L36 2L34 10L44 8L35 19Z', gold), mirror(shape('M25 28L18 36H23L21 43L30 33H25Z', gold))) },
  { id: 'octopus', name: '机房', draw: (c: Shades) => bot(c,
    mirror(box(10, 11, 8, 18, 4, shell) + box(20, 8, 6, 15, 3, shell)),
    mirror(box(18, 32, 11, 6, 2, c.light))) },
  { id: 'mushroom', name: '画师', draw: (c: Shades) => bot(c,
    stroke('M27 14L22 6', 4, c.dark), sparkle(23, c.light) + box(37, 30, 6, 11, 3, c.light),
    '<g transform="rotate(-12 30 15)">' + box(8, 8, 43, 12, 6, shell) + box(14, 16, 35, 4, 2, c.dark) + circle(18, 14, 3, gold) + '</g>') },
  { id: 'star', name: '星冠', draw: (c: Shades) => bot(c,
    shape('M19 20L16 6L26 11L32 3L38 11L48 6L45 20Z', gold), mirror(sparkle(24, gold)),
    shape('M32 10L36 15L32 20L28 15Z', gold)) },
  { id: 'cloud', name: '终端', draw: (c: Shades) => bot(c,
    circle(32, 18, 13, shell) + mirror(circle(19, 23, 10, shell)),
    stroke('M21 30L27 35L21 40M33 40H43', 3.6, c.light)) },
  { id: 'flame', name: '队长', draw: (c: Shades) => bot(c,
    shape('M22 19L16 6L28 13L32 3L36 13L48 6L42 19Z', shell),
    mirror(stroke('M20 32L27 35V39', 4, c.light))) },
  { id: 'sprout', name: '新芽', draw: (c: Shades) => bot(c,
    shape('M32 21Q14 20 18 5Q30 5 32 16Q34 4 48 5Q46 21 32 21Z', shell),
    mirror(stroke('M19 37Q24 27 29 37', 3.6, c.light))) },
  { id: 'ghost', name: '夜航', draw: (c: Shades) => bot(c,
    shape('M23 19A11 11 0 0 1 34 3Q29 15 44 12L40 20Z', gold),
    mirror(stroke('M19 34Q24 40 29 34', 3.5, c.light))) },
  { id: 'frog', name: '声波', draw: (c: Shades) => bot(c,
    mirror(circle(17, 18, 9, shell) + circle(17, 18, 5, c.dark)),
    stroke('M19 35H23L27 29L32 42L37 29L41 35H45', 3, c.light)) },
  { id: 'pudding', name: '心跳', draw: (c: Shades) => bot(c,
    box(22, 9, 20, 11, 4, c.dark) + box(25, 11, 14, 4, 2, c.light),
    mirror(shape('M24 42L18 35C14 29 22 27 24 32C26 27 34 29 30 35Z', c.light))) },
  { id: 'robot', name: '助手', draw: (c: Shades) => bot(c,
    stroke('M32 20L36 9', 3, c.dark) + circle(36, 9, 6, shell) + circle(34, 7, 2, '#fff'), mirror(leftEye(c))) },
  { id: 'capsule', name: '快进', draw: (c: Shades) => bot(c,
    shape('M20 20L31 6H39L32 17L44 9L41 19Z', shell),
    stroke('M22 30L28 35L22 40M35 30L41 35L35 40', 4, c.light)) },
  ...PEOPLE
]

// A face derived from an id picks only from these, so mascots and colours appended later are
// reached only by rerolling and never change the face an agent already shows.
export const DERIVED_MASCOTS = 18
export const DERIVED_COLOURS = 8

export function mascotSvg(mascot: Mascot, colour: Colour): string {
  const c = shades(colour.base)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>` +
    `<radialGradient id="b" gradientUnits="userSpaceOnUse" cx="24" cy="18" r="50"><stop offset="0" stop-color="${c.light}"/><stop offset=".55" stop-color="${c.base}"/><stop offset="1" stop-color="${c.dark}"/></radialGradient>` +
    `<radialGradient id="h"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `</defs>${mascot.draw(c)}</svg>`
}

// FNV-1a, with a second basis for a colour independent of the mascot. Both hashes always share
// their lowest bit, so the colour is read from higher bits: from the lowest, mascot and colour
// would agree on being odd or even and half the faces would never be derived.
function hash(s: string, basis = 2166136261): number {
  let h = basis
  for (const ch of s) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619)
  return h >>> 0
}

type Face = { mascot: Mascot; colour: Colour }
const mascotById = (id: string) => MASCOTS.find((each) => each.id === id)
const colourById = (id: string): Colour | undefined => PALETTE.find((each) => each.id === id)

function derivedFace(id: string): Face {
  return { mascot: MASCOTS[hash(id) % DERIVED_MASCOTS] ?? MASCOTS[0]!, colour: PALETTE[(hash(id, 0x9e3779b9) >>> 16) % DERIVED_COLOURS] ?? PALETTE[0] }
}

// The face an agent shows: the one the user rerolled, or, with none or one this client does not
// know, the one its id gives.
function faceOf(id: string, avatar: AgentProfileAvatar | undefined): Face {
  const mascot = avatar && mascotById(avatar.mascot)
  const colour = avatar && colourById(avatar.color)
  return mascot && colour ? { mascot, colour } : derivedFace(id)
}

export function agentAvatar(id: string, avatar?: AgentProfileAvatar): AgentProfileAvatar {
  const face = faceOf(id, avatar)
  return { mascot: face.mascot.id, color: face.colour.id }
}

// Another face, any of every mascot in every colour but the one it shows now.
export function rerolledAvatar(id: string, avatar: AgentProfileAvatar | undefined, random: () => number = Math.random): AgentProfileAvatar {
  const current = faceOf(id, avatar)
  const shown = MASCOTS.indexOf(current.mascot) * PALETTE.length + PALETTE.findIndex((each) => each.id === current.colour.id)
  const drawn = Math.min(Math.floor(random() * (MASCOTS.length * PALETTE.length - 1)), MASCOTS.length * PALETTE.length - 2)
  const pick = drawn >= shown ? drawn + 1 : drawn
  return { mascot: MASCOTS[Math.floor(pick / PALETTE.length)]!.id, color: PALETTE[pick % PALETTE.length]!.id }
}

const drawn = new Map<string, string>()
export function agentAvatarSvg(id: string, avatar?: AgentProfileAvatar): string {
  const face = faceOf(id, avatar)
  return mascotSvg(face.mascot, face.colour)
}

export function agentAvatarUri(id: string, avatar?: AgentProfileAvatar): string {
  const face = faceOf(id, avatar)
  const key = `${face.mascot.id}/${face.colour.id}`
  let uri = drawn.get(key)
  if (!uri) {
    uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(agentAvatarSvg(id, avatar))}`
    drawn.set(key, uri)
  }
  return uri
}
