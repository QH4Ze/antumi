// The website's hills behind the first-run page: by day in a light theme, by night in a dark one.
// Drawn from a few heights and a fixed seed, so they are the same every time and ship as no image.
const WIDTH = 1536
const FOOT = 830
const STEP = 128

// From the farthest to the nearest: the heights every STEP across, low in the middle where the page
// is read, and how rough the slope is.
const RIDGES: ReadonlyArray<readonly [heights: readonly number[], roughness: number]> = [
  [[290, 336, 303, 425, 508, 530, 531, 522, 500, 405, 333, 270, 316], 62],
  [[256, 334, 375, 385, 480, 520, 530, 500, 442, 409, 368, 345, 275], 56],
  [[370, 354, 423, 465, 520, 538, 530, 521, 493, 471, 407, 342, 399], 49],
  [[381, 433, 462, 535, 572, 604, 584, 562, 517, 500, 433, 429, 365], 38],
  [[450, 504, 528, 579, 627, 680, 691, 620, 614, 562, 548, 491, 463], 34],
  [[520, 571, 655, 661, 711, 761, 726, 695, 660, 636, 625, 551, 514], 29],
  [[593, 678, 710, 754, 790, 821, 830, 786, 730, 690, 652, 605, 578], 19]
]

function skyline(): string[] {
  let seed = 107
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const split = (x: number, from: number, to: number, width: number, noise: number): string => {
    if (width <= 2) return `${x},${Math.round(from)} `
    const middle = (from + to) / 2 + random() * noise
    return split(x, from, middle, width / 2, noise * 0.62) + split(x + width / 2, middle, to, width / 2, noise * 0.62)
  }
  return RIDGES.map(([heights, roughness]) => heights.slice(1).map((to, index) => split(index * STEP, heights[index] ?? to, to, STEP, roughness)).join('')
    + `${WIDTH},${heights.at(-1)} ${WIDTH},${FOOT} 0,${FOOT}`)
}

const SLOPES = skyline()
const WING = 'M0 0Q9 -2 15 5Q20 -4 31 -6Q21 -1 16 8Q8 2 0 0Z'
const BIRDS = ['translate(1310 190) rotate(-8) scale(.95)', 'translate(1356 164) rotate(14) scale(.55)', 'translate(1264 176) rotate(19) scale(.47)', 'translate(214 206) rotate(10) scale(.65)', 'translate(176 184) rotate(-10) scale(.4)']
const STARS: ReadonlyArray<readonly [x: number, y: number, r: number]> = [
  [96, 92, 1.4], [188, 212, 1], [262, 74, 1.1], [338, 168, 1.5], [452, 58, 1], [1088, 66, 1.2], [1172, 190, 1], [1246, 102, 1.6], [1330, 210, 1.1], [1392, 72, 1], [1462, 148, 1.4], [58, 236, 1]
]

export function WelcomeScenery() {
  return (
    <div className="welcome-scenery" aria-hidden="true">
      <svg viewBox={`0 0 ${WIDTH} ${FOOT}`} preserveAspectRatio="none">
        <defs>{SLOPES.map((_, index) => (
          <linearGradient key={index} id={`welcome-slope-${index}`} x2="0" y2="1"><stop className={`welcome-slope-${index}`} /><stop offset=".48" className="welcome-mist" /></linearGradient>
        ))}</defs>
        {SLOPES.map((points, index) => <polygon key={index} points={points} fill={`url(#welcome-slope-${index})`} />)}
      </svg>
      {/* Not stretched with the hills: a bird or a star keeps its shape in any window. */}
      <svg viewBox={`0 0 ${WIDTH} ${FOOT}`} preserveAspectRatio="xMidYMin slice">
        <g className="welcome-birds">{BIRDS.map((transform, index) => <g key={transform} transform={transform}><path d={WING} style={{ animationDelay: `-${index * 0.37}s` }} /></g>)}</g>
        <g className="welcome-stars">{STARS.map(([x, y, r], index) => <circle key={x} cx={x} cy={y} r={r} style={{ animationDelay: `-${index * 0.7}s` }} />)}</g>
      </svg>
    </div>
  )
}
