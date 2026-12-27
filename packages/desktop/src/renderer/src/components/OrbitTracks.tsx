import { memo } from 'react'

// The first 32 bits of a call's random UUID are uniform and stable across clients.
export function orbitPattern(id: string) {
  const roll = Number.parseInt(id.slice(0, 8), 16) / 2 ** 32
  if (roll < .35) return 'planet'
  if (roll < .65) return 'infinity'
  if (roll < .9) return 'stars'
  return 'helix'
}

type Pattern = ReturnType<typeof orbitPattern>

// Coordinates match the node centres in TeamOrbit's 500 × 200 view box.
const helix = Array.from({ length: 37 }, (_, i) => {
  const offset = Math.sin(i * Math.PI / 9) * 39
  return { x: 95 + 310 * i / 36, offset }
})
function strand(side: number, end?: number) {
  const points = end === undefined ? helix : helix.slice(0, 33)
  const path = 'M' + points.map(({ x, offset }) => `${x.toFixed(1)} ${(92 + side * offset).toFixed(1)}`).join(' L')
  return end === undefined ? path : path + ` Q388 ${end} 405 ${end}`
}
const strands = [strand(1), strand(-1)]
const infinity = 'M250 92 C155 -12 55 34 55 92 S155 196 250 92 C345 -12 445 34 445 92 S345 196 250 92'

export const OrbitTracks = memo(function OrbitTracks({ pattern }: { pattern: Pattern }) {
  switch (pattern) {
    case 'planet':
      return <>{[-14, 14].map((angle) => <g key={angle} transform={`rotate(${angle} 250 92)`}>
        <ellipse cx="250" cy="92" rx="210" ry="54" />
        <ellipse className="orbit-comet" cx="250" cy="92" rx="210" ry="54" pathLength="100" />
      </g>)}</>
    case 'infinity':
      return <g>
        <path className="orbit-loop" d={infinity} />
        <path className="orbit-comet" d={infinity} pathLength="100" />
        <path className="orbit-comet orbit-opposite" d={infinity} pathLength="100" />
      </g>
    case 'stars':
      return <g className="orbit-stars">
        <path d="M95 92 L38 65 74 17 140 36 224 10 310 24 350 51 459 32 475 103 405 138 M95 92 L55 151 157 161 232 180 333 157 378 184" />
        {[[38,65],[74,17],[140,36],[224,10],[310,24],[350,51],[459,32],[475,103],[55,151],[157,161],[232,180],[333,157],[378,184]].map(([x,y]) =>
          <circle key={x} cx={x} cy={y} r="2" />)}
      </g>
    case 'helix':
      return <g className="orbit-helix">
        {helix.map(({ x, offset }) => <line key={x} x1={x} x2={x} y1={92 - offset} y2={92 + offset} />)}
        {strands.map((d) => <path key={d} d={d} />)}
      </g>
  }
})

export function orbitRoute(pattern: Pattern, end: number) {
  const side = end > 92 ? 1 : -1
  const middle = end === 92
  switch (pattern) {
    case 'planet':
      return `M95 92 Q168 62 250 92 C314 118 327 ${end} 405 ${end}`
    case 'infinity':
      return `M95 92 C95 ${92 + side * 90} 185 ${92 + side * 72} 250 92 Q335 ${92 + side * 92} 405 ${end}`
    case 'stars':
      if (middle) return 'M95 92 L145 62 202 103 250 92 300 71 355 101 405 92'
      return side < 0 ? `M95 92 L140 36 183 56 250 92 310 24 350 51 405 ${end}`
        : `M95 92 L157 161 196 129 250 92 291 114 333 157 405 ${end}`
    case 'helix':
      if (middle) return 'M95 92 H405'
      return strand(-side, end)
  }
}

// Positions are percentages of the same view box used for the small team.
export function orbitPosition(count: number, index: number) {
  if (count <= 3) return { x: 81, y: count === 1 ? 46 : count === 2 ? 22 + index * 47 : 15 + index * 31 }
  if (count > 7) return { x: index % 2 === 0 ? 30 : 70, y: index < 2 ? 23 : 63 }
  const left = index % 2 === 0
  const rows = left ? Math.ceil(count / 2) : Math.floor(count / 2)
  const offset = Math.floor(index / 2) / (rows - 1) - .5
  const x = rows === 2 ? 25 : 14 + 20 * Math.abs(offset)
  return { x: left ? x : 100 - x, y: 45 + offset * (rows === 2 ? 42 : 60) }
}

export function radialRoute(x: number, y: number) {
  return `M250 92 Q${100 + x * 3} ${y < 45 ? 112 : 68} ${x * 5} ${y * 2}`
}

export function OrbitRings({ layered }: { layered: boolean }) {
  const rings = layered ? [[215, 82, 0], [145, 64, 0]] : [[185, 76, -9], [158, 66, 12]]
  return <>{rings.map(([rx, ry, angle]) => <g key={rx} transform={`rotate(${angle} 250 92)`}>
    <ellipse cx="250" cy="92" rx={rx} ry={ry} />
    <ellipse className="orbit-comet" cx="250" cy="92" rx={rx} ry={ry} pathLength="100" />
  </g>)}</>
}
