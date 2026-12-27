import type { ReactNode, Ref } from 'react'
import type { AnnualReview, AnnualWords } from '@antumi/protocol'
import { annualTitle, growth, longestRest, longestStreak, modelBands, modelChanges, storyScenes, type ModelBand, type StoryScene } from '../annual-review'
import { getLanguage, t } from '../i18n'
import { agentLabel } from '../labels'
import { compact as compactNumber } from '../stat-format'
import { dateText, dayText as spacedDay, doneInAntumi, Face, Foot, HOUR_MS, monthText, number, titleReason, titleText, YearInDays } from './AnnualCard'
import styles from './annual-card.css?raw'

type Told = { review: AnnualReview; words: AnnualWords | null; hidden: ReadonlySet<string> }

const clock = (minute: number) => new Date(2000, 0, 1, 0, minute).toLocaleTimeString(getLanguage(), { hour: 'numeric', minute: '2-digit' })
// Never broken between the figure and its 万 or 亿.
const compact = (value: number) => compactNumber(value).replace(/(\d)(?=\p{Script=Han})/gu, '$1\u2060')
const dayText = (day: string) => spacedDay(day).replaceAll(' ', '\u00a0')
// Chinese may break after any character: a headline breaks between its clauses first.
const Headline = ({ children }: { children: string }) => <h3>{children.split(/(?<=，)/).map((clause, index) => <span key={index}>{clause}</span>)}</h3>
// A large number to say aloud: two digits that count.
const about = (value: number) => compact(Number(value.toPrecision(2)))
// The tokens of the novel each language's readers know as the long one, at a token a character in
// Chinese and four tokens for three words elsewhere.
const novel = () => getLanguage().startsWith('zh') ? 1_000_000 : 780_000

function Opening({ review }: Told) {
  const read = review.tokens / novel()
  return <>
    <p className="annual-over">{t('AnnualReview.mine')}</p>
    <YearInDays review={review} />
    <Headline>{t('AnnualReview.story.opening', { days: review.days.length, tokens: compact(review.tokens) })}</Headline>
    {read >= 2 && <p className="annual-tell">{t('AnnualReview.story.novel', { times: about(read) })}</p>}
  </>
}

// The first day beside the busiest, each a disc as large as its use.
function Start({ review }: Told) {
  const { days, busiest, firstAgent } = review, first = days[0]
  if (!first || !busiest || !firstAgent) return null
  const most = 520, least = Math.max(5, most / Math.sqrt(growth(review)))
  return <>
    <Headline>{t('AnnualReview.story.startTitle', { day: dayText(first.day) })}</Headline>
    <p className="annual-tell">{t('AnnualReview.story.start', { agent: agentLabel(firstAgent), tokens: compact(first.tokens) })}</p>
    <div className="annual-grown">
      <i style={{ width: most, height: most }} />
      <i style={{ width: least, height: least }} />
      <small style={{ left: 40 + least + 12, bottom: 400 + least / 2 }}>{dayText(first.day)}</small>
      <p><b>{t('AnnualReview.story.times', { times: about(growth(review)) })}</b>{t('AnnualReview.story.grown', { day: dayText(busiest.day), tokens: compact(busiest.tokens) })}</p>
    </div>
  </>
}

// The share of days from which an hour is said to always have use.
const ALWAYS = 0.75

// A ray for each hour, midnight at the top, as long as the days it had use are many.
function Hours({ review }: Told) {
  const most = Math.max(...review.hours), hour = review.hours.indexOf(most)
  return <>
    <Headline>{t(most >= review.days.length * ALWAYS ? 'AnnualReview.story.hoursTitle' : 'AnnualReview.story.hoursMost', { time: clock(hour * 60) })}</Headline>
    <p className="annual-tell">{t('AnnualReview.story.hours', { active: review.days.length, days: most })}</p>
    <svg className="annual-picture" viewBox="-230 -230 460 460">
      {review.hours.map((days, index) => <line key={index} data-most={index === hour || undefined} transform={`rotate(${index * 15})`} y1={-84} y2={-88 - 112 * (days / most)} />)}
      {[0, 6, 12, 18].map((at) => <text key={at} x={Math.sin(at / 12 * Math.PI) * 54} y={-Math.cos(at / 12 * Math.PI) * 54 + 6}>{at}</text>)}
    </svg>
  </>
}

// A star for each night: spread evenly, yet in no pattern (the R2 sequence), and clear of the moon.
function stars(count: number): Array<{ x: number; y: number; size: number }> {
  const all: Array<{ x: number; y: number; size: number }> = []
  for (let index = 0; all.length < count; index++) {
    const x = 24 + (0.5 + index * 0.7548776662466927) % 1 * 492, y = 14 + (0.5 + index * 0.5698402909980532) % 1 * 250
    if (Math.hypot(x - 448, y - 98) >= 68) all.push({ x, y, size: (2.5 + (index * 7) % 5) * (count > 120 ? 0.7 : 1) })
  }
  return all
}
const starPath = ({ x, y, size }: { x: number; y: number; size: number }) => {
  const far = size * 1.6, near = size * 0.25
  return `M${x} ${y - far}Q${x + near} ${y - near} ${x + far} ${y}Q${x + near} ${y + near} ${x} ${y + far}Q${x - near} ${y + near} ${x - far} ${y}Q${x - near} ${y - near} ${x} ${y - far}z`
}

function Nights({ review }: Told) {
  const { count, latest } = review.nights
  if (!latest) return null
  return <>
    <Headline>{t('AnnualReview.story.nightsTitle', { count })}</Headline>
    <p className="annual-tell">{t('AnnualReview.story.nights', { day: dayText(latest.day), time: clock(latest.minute) })}</p>
    <svg className="annual-picture annual-sky" viewBox="0 0 540 420">
      <path className="annual-moon" d="M452 52a46 46 0 1 0 36 74 38 38 0 0 1-36-74z" />
      {stars(count).map((star, index) => <path key={index} d={starPath(star)} />)}
    </svg>
    <div className="annual-awake"><Face title="nonstop" /></div>
  </>
}

const BANDS = { width: 540, height: 360, models: 6 } as const

// Where in a band its name fits whole, the roomiest place there is; null where it would lie over others.
function roomFor(spans: ModelBand['spans'], width: number): { x: number; y: number } | null {
  const step = BANDS.width / (spans.length - 1), tall = 11
  const at = (x: number) => {
    const left = Math.min(spans.length - 2, Math.floor(x / step)), part = x / step - left, eased = part * part * (3 - 2 * part)
    const a = spans[left], b = spans[left + 1]
    return a && b ? { from: (a.from + (b.from - a.from) * eased) * BANDS.height, to: (a.to + (b.to - a.to) * eased) * BANDS.height } : { from: 0, to: 0 }
  }
  let best: { x: number; y: number; room: number } | null = null
  for (let x = width / 2 + 6; x <= BANDS.width - width / 2 - 6; x += 6) {
    const across = [-0.5, -0.25, 0, 0.25, 0.5].map((part) => at(x + part * width))
    const from = Math.max(...across.map((span) => span.from)), to = Math.min(...across.map((span) => span.to))
    if (to - from >= tall * 2 && to - from > (best?.room ?? 0)) best = { x, y: (from + to) / 2, room: to - from }
  }
  return best
}

// The models taking over from each other, as shares of each month.
function Models({ review }: Told) {
  const { months, bands } = modelBands(review.months, BANDS.models)
  const step = BANDS.width / (months.length - 1)
  const edge = (points: number[], back: boolean) => {
    const at = points.map((share, index) => ({ x: index * step, y: share * BANDS.height }))
    if (back) at.reverse()
    return at.map(({ x, y }, index) => { const last = at[index - 1]; return last ? `C${(last.x + x) / 2} ${last.y} ${(last.x + x) / 2} ${y} ${x} ${y}` : `${back ? 'L' : 'M'}${x} ${y}` }).join('')
  }
  const names = bands.flatMap(({ model, spans }, index) => model === null ? [] : [{ model, index, place: roomFor(spans, model.length * 8.6 + 12) }])
  const changes = modelChanges(review.months)
  const first = months[0], last = months.at(-1)
  return <>
    <Headline>{t('AnnualReview.story.modelsTitle', { first: review.months.find(({ model }) => model !== null)?.model ?? '', last: changes.at(-1)?.model ?? '' })}</Headline>
    <p className="annual-tell">{t('AnnualReview.story.models', { count: changes.length })}</p>
    <svg className="annual-picture annual-bands" viewBox={`0 0 ${BANDS.width} ${BANDS.height}`}>
      {bands.map(({ model, spans }, index) => <path key={index} data-band={model === null ? 'other' : index} d={`${edge(spans.map(({ from }) => from), false)}${edge(spans.map(({ to }) => to), true)}z`} />)}
      {names.map(({ model, place }) => place && <text key={model} x={place.x} y={place.y + 5}>{model}</text>)}
    </svg>
    <p className="annual-ends"><span>{first && monthText(first)}</span><span>{last && monthText(last)}</span></p>
    <p className="annual-bands annual-unplaced">{names.map(({ model, index, place }) => !place && <span key={model}><svg viewBox="0 0 10 10"><circle data-band={index} cx="5" cy="5" r="5" /></svg>{model}</span>)}</p>
  </>
}

function Busiest({ review }: Told) {
  const { busiest } = review
  if (!busiest) return null
  const most = Math.max(...busiest.hours), hour = busiest.hours.indexOf(most)
  return <>
    <Headline>{t('AnnualReview.story.busiestTitle', { day: dayText(busiest.day), weekday: dateText(busiest.day, { weekday: 'long' }) })}</Headline>
    <p className="annual-tell">{t(busiest.projects > 1 ? 'AnnualReview.story.busiest' : 'AnnualReview.story.busiestOne', { sessions: busiest.sessions, projects: busiest.projects })}</p>
    <div className="annual-hours">{busiest.hours.map((tokens, index) => <i key={index} data-most={index === hour || undefined} style={{ height: `${Math.max(1, tokens / most * 100)}%` }} />)}</div>
    <p className="annual-ends"><span>{clock(0)}</span><span>{clock(720)}</span><span>{clock(23 * 60 + 59)}</span></p>
    <p className="annual-tell annual-after">{t('AnnualReview.story.busiestHour', { tokens: compact(busiest.tokens), time: clock(hour * 60) })}</p>
  </>
}

// A path of as many steps as days, back and forth across the card.
function Streak({ review }: Told) {
  const streak = longestStreak(review.days), rest = longestRest(review.days)
  if (!streak) return null
  const across = Math.max(7, Math.ceil(Math.sqrt(streak.days * 1.5))), gap = 460 / across, rows = Math.ceil(streak.days / across)
  const steps = Array.from({ length: streak.days }, (_, index) => {
    const row = Math.floor(index / across), place = index % across
    return { x: (row % 2 ? across - 1 - place : place) * gap + gap / 2, y: row * gap + gap / 2 }
  })
  const end = steps.at(-1)
  return <>
    <Headline>{t('AnnualReview.story.streakTitle', { days: streak.days })}</Headline>
    <p className="annual-tell">{t('AnnualReview.story.streak', { from: dayText(streak.from), to: dayText(streak.to) })}</p>
    <svg className="annual-picture annual-path" viewBox={`0 0 460 ${rows * gap}`} style={{ maxHeight: 350 }}>
      <polyline points={steps.map(({ x, y }) => `${x},${y}`).join(' ')} strokeWidth={gap * 0.62} />
      {steps.map(({ x, y }, index) => <circle key={index} cx={x} cy={y} r={gap * 0.13} />)}
      {end && <circle data-end cx={end.x} cy={end.y} r={gap * 0.4} />}
    </svg>
    {rest && rest.days >= 3 && <p className="annual-tell annual-after">{t('AnnualReview.story.rest', { days: rest.days, from: dayText(rest.from) })}</p>}
  </>
}

// The time agents worked in Antumi as days without a break, a disc each: its light half and its dark.
function Worked({ review }: Told) {
  const hours = review.antumi.workedMs / HOUR_MS, days = Math.floor(hours / 24)
  const discs = days > 0 ? days : Math.floor(hours), across = Math.max(6, Math.ceil(Math.sqrt(discs * 1.5)))
  const since = review.antumi.since?.startsWith(`${review.year}-`) ? review.antumi.since : null
  const rest = doneInAntumi(review).slice(1)
  return <>
    <Headline>{days > 0 ? t('AnnualReview.story.workedDays', { days }) : t('AnnualReview.story.workedHours', { hours: discs })}</Headline>
    <p className="annual-tell">{days === 0 ? t('AnnualReview.story.workedNote') : since ? t('AnnualReview.story.workedSince', { day: dayText(since), hours: number(Math.round(hours)) }) : t('AnnualReview.story.worked', { hours: number(Math.round(hours)) })}</p>
    <div className="annual-discs" data-of={days > 0 ? 'days' : 'hours'} style={{ gridTemplateColumns: `repeat(${across}, 1fr)`, gap: 60 / across }}>{Array.from({ length: discs }, (_, index) => <i key={index} />)}</div>
    <dl className="annual-figures annual-after">{rest.map(({ label, value }) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}</dl>
  </>
}

function Said({ words, hidden }: Told) {
  const [top, ...others] = words?.top.filter(({ word }) => !hidden.has(word)) ?? []
  if (!top) return null
  return <>
    <Headline>{t('AnnualReview.story.saidTitle')}</Headline>
    <p className="annual-loud" style={{ fontSize: Math.min(190, 440 / [...top.word].reduce((width, letter) => width + (/\p{Script=Han}/u.test(letter) ? 1 : 0.6), 0)) }}>{top.word}</p>
    <p className="annual-tell">{t('AnnualReview.story.said', { count: top.count })}</p>
    <ol className="annual-others">{others.slice(0, 4).map(({ word, count }) => <li key={word}><b>{word}</b>{number(count)}</li>)}</ol>
  </>
}

function Ending({ review }: Told) {
  const title = annualTitle(review)
  return <>
    <p className="annual-over">{t('AnnualReview.story.endingOver')}</p>
    <div className="annual-title"><Face title={title} /><h3>{titleText(title)}</h3><p className="annual-sub">{titleReason(title)}</p></div>
    <p className="annual-bye">{t('AnnualReview.story.ending', { year: String(review.year + 1) })}</p>
    <Foot review={review} />
  </>
}

const SCENES: Record<StoryScene, (told: Told) => ReactNode> = {
  opening: Opening, start: Start, hours: Hours, nights: Nights, models: Models, busiest: Busiest, streak: Streak, worked: Worked, said: Said, ending: Ending
}

export function AnnualScene({ scene, ...told }: Told & { scene: StoryScene }) {
  const Scene = SCENES[scene]
  return <section className="annual annual-scene" data-scene={scene}><Scene {...told} /></section>
}

// The scenes one under another: scrolled a screen at a time, and saved as one long picture.
export function AnnualStory({ ref, ...told }: Told & { ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className="annual annual-story" lang={getLanguage()}>
      <style>{styles}</style>
      {storyScenes(told.review, told.words, told.hidden).map((scene) => <AnnualScene key={scene} scene={scene} {...told} />)}
    </div>
  )
}
