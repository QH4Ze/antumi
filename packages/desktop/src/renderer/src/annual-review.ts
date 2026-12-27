import type { AnnualReview, AnnualWords, WorkKind } from '@antumi/protocol'
import { addDays, daysBetween } from './day-key'

export const ANNUAL_CARDS = ['overview', 'days', 'models', 'agents', 'antumi', 'words', 'title'] as const
export type AnnualCardKind = (typeof ANNUAL_CARDS)[number]

// The year looked back on around its end, from mid-December through January; null at other times.
export function annualSeason(today: string): number | null {
  const [year = 0, month, day = 0] = today.split('-').map(Number)
  return month === 12 && day >= 15 ? year : month === 1 ? year - 1 : null
}

export function yearDays(year: number): string[] {
  const first = `${year}-01-01`
  return Array.from({ length: daysBetween(first, `${year + 1}-01-01`) }, (_, index) => addDays(first, index))
}

// 0 for a day without use, else 1 to 5 by where it stands among the year's days: a few huge days
// would leave the rest all alike by amount.
export function dayLevels(days: AnnualReview['days']): Map<string, number> {
  const sorted = days.map((day) => day.tokens).sort((a, b) => a - b)
  return new Map(days.map(({ day, tokens }) => [day, 1 + Math.min(4, Math.floor((sorted.indexOf(tokens) / sorted.length) * 5))]))
}

export type Streak = { from: string; to: string; days: number }
export function longestStreak(days: AnnualReview['days']): Streak | null {
  let best: Streak | null = null, current: Streak | null = null
  for (const { day } of days) {
    current = current && daysBetween(current.to, day) === 1 ? { from: current.from, to: day, days: current.days + 1 } : { from: day, to: day, days: 1 }
    // The later of two as long: it is the one still remembered.
    if (!best || current.days >= best.days) best = current
  }
  return best
}

export const busiestOf = (days: AnnualReview['days']) => days.reduce<AnnualReview['days'][number] | null>((most, day) => most && most.tokens >= day.tokens ? most : day, null)

const weekend = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())
export const weekendShare = ({ days, tokens }: AnnualReview) => tokens > 0 ? days.filter(({ day }) => weekend(day)).reduce((sum, day) => sum + day.tokens, 0) / tokens : 0

// The months whose most used model was another than the month's before.
export function modelChanges(months: AnnualReview['months']): Array<{ month: string; model: string }> {
  const changes: Array<{ month: string; model: string }> = []
  let last: string | null = null
  for (const { month, model } of months) {
    if (model === null) continue
    if (last !== null && model !== last) changes.push({ month, model })
    last = model
  }
  return changes
}

export const annualTitles = ['nonstop', 'conductor', 'polyglot', 'weekender', 'explorer', 'loyal', 'sprinter', 'steady', 'newcomer'] as const
export type AnnualTitle = (typeof annualTitles)[number]

// The first that holds, the rarest first; the last always does.
const TITLE_RULES: Record<AnnualTitle, (review: AnnualReview) => boolean> = {
  nonstop: ({ days }) => (longestStreak(days)?.days ?? 0) >= 60,
  conductor: ({ antumi }) => antumi.delegations >= 50,
  polyglot: ({ agents, tokens }) => agents.filter((row) => row.tokens >= tokens * 0.05).length >= 4,
  weekender: (review) => review.days.length >= 30 && weekendShare(review) >= 0.4,
  explorer: ({ months }) => modelChanges(months).length >= 4,
  loyal: ({ months }) => months.length >= 3 && modelChanges(months).length === 0 && months.some(({ model }) => model !== null),
  sprinter: ({ months, tokens }) => months.length >= 3 && months.some((month) => month.tokens >= tokens * 0.6),
  steady: ({ days }) => days.length >= 100,
  newcomer: () => true
}
export const annualTitle = (review: AnnualReview): AnnualTitle => annualTitles.find((title) => TITLE_RULES[title](review)) ?? 'newcomer'

// What there is enough of to fill a card.
export function annualCardKinds(review: AnnualReview, words: AnnualWords | null): AnnualCardKind[] {
  if (review.tokens === 0) return []
  const has: Record<AnnualCardKind, boolean> = {
    overview: true, days: review.days.length > 1, models: review.months.filter(({ model }) => model !== null).length > 1,
    agents: review.agents.length > 1 || review.projects.length > 1, antumi: review.antumi.turns > 0,
    words: (words?.top.length ?? 0) >= 5, title: true
  }
  return ANNUAL_CARDS.filter((kind) => has[kind])
}

// Each kind of work's share of the messages whose kind could be told.
export function workShares(kinds: ReadonlyArray<{ kind: WorkKind; count: number }>, most: number): Array<{ kind: WorkKind; share: number }> {
  const total = kinds.reduce((sum, { count }) => sum + count, 0)
  return kinds.slice(0, most).map(({ kind, count }) => ({ kind, share: count / total }))
}

export const STORY_SCENES = ['opening', 'start', 'hours', 'nights', 'models', 'busiest', 'streak', 'worked', 'said', 'ending'] as const
export type StoryScene = (typeof STORY_SCENES)[number]

// How often the busiest day's use is the first day's.
export const growth = ({ days, busiest }: AnnualReview): number => days[0] && busiest ? busiest.tokens / days[0].tokens : 1

// The longest time without use between two days with it.
export function longestRest(days: AnnualReview['days']): Streak | null {
  let best: Streak | null = null
  days.forEach(({ day }, index) => {
    const before = days[index - 1]
    const rested = before ? daysBetween(before.day, day) - 1 : 0
    if (rested > (best?.days ?? 0)) best = { from: addDays(day, -rested), to: addDays(day, -1), days: rested }
  })
  return best
}

// The year as a few moments, a screen for each. One there is little to tell of is left out: nobody
// is shown an empty screen, nor a sentence about nothing.
export function storyScenes(review: AnnualReview, words: AnnualWords | null, hidden: ReadonlySet<string> = new Set()): StoryScene[] {
  if (review.tokens === 0) return []
  const told = review.days.length >= 7
  const has: Record<StoryScene, boolean> = {
    opening: true, start: told && review.firstAgent !== null && growth(review) >= 12, hours: told, nights: review.nights.count >= 3 && review.nights.latest !== null,
    models: modelMonths(review.months).length >= 3 && modelChanges(review.months).length > 0, busiest: told && review.busiest !== null,
    streak: (longestStreak(review.days)?.days ?? 0) >= 7, worked: review.antumi.workedMs >= 3_600_000,
    said: (words?.top.filter(({ word }) => !hidden.has(word)).length ?? 0) >= 5, ending: true
  }
  return STORY_SCENES.filter((scene) => has[scene])
}

const modelMonths = (months: AnnualReview['months']) => months.filter(({ models }) => models.length > 0)

export type ModelBand = { model: string | null; spans: Array<{ from: number; to: number }> }
// The models' shares of each month with use, stacked from 0 to 1, by when each first came up; null
// is all the others. Shares, as the first months would be a hair's breadth by amount.
export function modelBands(all: AnnualReview['months'], most: number): { months: string[]; bands: ModelBand[] } {
  const months = modelMonths(all)
  const sums = new Map<string, number>()
  for (const { tokens, models } of months) for (const { model, tokens: spent } of models) sums.set(model, (sums.get(model) ?? 0) + spent / tokens)
  const first = (model: string) => months.findIndex(({ models }) => models.some((row) => row.model === model))
  const shown = [...sums].sort((a, b) => b[1] - a[1]).slice(0, most).map(([model]) => model).sort((a, b) => first(a) - first(b))
  const tops = months.map(() => 0)
  const band = (model: string | null, share: (month: AnnualReview['months'][number], from: number) => number): ModelBand => ({
    model, spans: months.map((month, index) => { const from = tops[index] ?? 0, to = Math.min(1, from + share(month, from)); tops[index] = to; return { from, to } })
  })
  const bands = shown.map((model) => band(model, ({ tokens, models }) => (models.find((row) => row.model === model)?.tokens ?? 0) / tokens))
  return { months: months.map(({ month }) => month), bands: [...bands, band(null, (_, from) => 1 - from)] }
}

// 「2026」 or any year in cells, one for each of its days, filled column by column. Every digit is
// made of blocks of 2 by 3 cells; the blocks a year has too many or too few cells for are evened out
// by leaving the last ones off, or by going on under the last digit.
const DIGITS: Record<string, readonly string[]> = {
  0: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '#####'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], 3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'], 5: ['#####', '#....', '#....', '####.', '....#', '....#', '####.'],
  6: ['.###.', '#...#', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '..#..', '..#..', '..#..'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '#...#', '.###.']
}
export function yearCells(year: number): Array<{ x: number; y: number }> {
  const count = yearDays(year).length
  const cells = [...String(year)].flatMap((digit, place) => (DIGITS[digit] ?? []).flatMap((row, top) => [...row].flatMap((block, left) => block !== '#' ? []
    : Array.from({ length: 6 }, (_, cell) => ({ x: place * 12 + left * 2 + cell % 2, y: top * 3 + Math.floor(cell / 2) })))))
  cells.sort((a, b) => a.x - b.x || a.y - b.y)
  for (let more = 0; cells.length < count; more++) cells.push({ x: 45 - more % 46, y: 22 + Math.floor(more / 46) })
  return cells.slice(0, count)
}
