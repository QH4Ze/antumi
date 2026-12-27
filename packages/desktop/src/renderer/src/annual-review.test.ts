import { describe, expect, it } from 'vitest'
import type { AnnualReview } from '@antumi/protocol'
import { annualCardKinds, annualSeason, annualTitle, dayLevels, longestRest, longestStreak, modelBands, modelChanges, storyScenes, weekendShare, yearCells, yearDays } from './annual-review'

const review = (patch: Partial<AnnualReview> = {}): AnnualReview => {
  const days = patch.days ?? []
  return {
    year: 2026, first: days[0]?.day ?? null, last: days.at(-1)?.day ?? null, tokens: days.reduce((sum, day) => sum + day.tokens, 0), cacheRead: 0, insideTokens: 0,
    costUsd: null, partCost: false, sessions: 1, days, months: [], firstAgent: null, hours: Array.from({ length: 24 }, () => 0), nights: { count: 0, latest: null }, busiest: null, agents: [], projects: [],
    antumi: { since: null, workedMs: 0, turns: 0, tasksDone: 0, delegations: 0, teamRuns: 0 }, ...patch
  }
}
const run = (from: number, count: number, tokens = 10) => yearDays(2026).slice(from, from + count).map((day) => ({ day, tokens }))

describe('annual review', () => {
  it('is offered from mid-December through January, for the year that ends', () => {
    expect(['2026-12-14', '2026-12-15', '2026-12-31', '2027-01-31', '2027-02-01'].map(annualSeason)).toEqual([null, 2026, 2026, 2026, null])
  })

  it.each([2025, 2026, 2027, 2028, 2031, 2044, 2088])('writes %i in a cell for each of its days, none over another', (year) => {
    const cells = yearCells(year)
    expect(cells).toHaveLength(year % 4 === 0 ? 366 : 365)
    expect(new Set(cells.map(({ x, y }) => `${x}/${y}`)).size).toBe(cells.length)
  })

  it('finds the longest run of days, the later of two as long', () => {
    expect(longestStreak([...run(0, 3), ...run(10, 3)])).toEqual({ from: '2026-01-11', to: '2026-01-13', days: 3 })
    expect(longestStreak([])).toBeNull()
  })

  it('levels days by rank, so one huge day does not flatten the others', () => {
    const levels = dayLevels([1, 2, 3, 4, 1_000_000].map((tokens, index) => ({ day: `2026-01-0${index + 1}`, tokens })))
    expect([...levels.values()]).toEqual([1, 2, 3, 4, 5])
  })

  it('counts a change of model across a month without a known one', () => {
    const month = (name: string, model: string | null) => ({ month: name, tokens: 1, model, modelTokens: 1, models: model === null ? [] : [{ model, tokens: 1 }] })
    expect(modelChanges([month('2026-01', 'a'), month('2026-02', null), month('2026-03', 'a'), month('2026-04', 'b')])).toEqual([{ month: '2026-04', model: 'b' }])
  })

  it('gives everyone a title, by the first rule that holds', () => {
    expect(annualTitle(review({ days: run(0, 60) }))).toBe('nonstop')
    expect(annualTitle(review({ days: run(0, 1) }))).toBe('newcomer')
    // 2026-01-03 is a Saturday.
    const weekends = yearDays(2026).filter((_, index) => index % 7 === 2 || index % 7 === 3).map((day) => ({ day, tokens: 5 }))
    expect(weekendShare(review({ days: weekends }))).toBe(1)
    expect(annualTitle(review({ days: weekends }))).toBe('weekender')
  })

  it('leaves out the cards it has nothing for', () => {
    expect(annualCardKinds(review(), null)).toEqual([])
    expect(annualCardKinds(review({ days: run(0, 1) }), null)).toEqual(['overview', 'title'])
  })

  it('tells only the moments there were', () => {
    expect(storyScenes(review(), null)).toEqual([])
    expect(storyScenes(review({ days: run(0, 2) }), null)).toEqual(['opening', 'ending'])
    const days = [...run(40, 1), ...run(100, 8, 500)]
    const busiest = { day: '2026-04-11', tokens: 500, hours: [], sessions: 1, projects: 1 }
    expect(storyScenes(review({ days, busiest, firstAgent: 'claude' }), null)).toEqual(['opening', 'start', 'hours', 'busiest', 'streak', 'ending'])
  })

  it('finds the longest rest between two days of use', () => {
    expect(longestRest([...run(0, 2), ...run(5, 1), ...run(12, 1)])).toEqual({ from: '2026-01-07', to: '2026-01-12', days: 6 })
    expect(longestRest(run(0, 4))).toBeNull()
  })

  it('stacks the models of each month with use up to all of it', () => {
    const month = (name: string, models: Array<[string, number]>) => ({ month: name, tokens: 10, model: models[0]?.[0] ?? null, modelTokens: 0, models: models.map(([model, tokens]) => ({ model, tokens })) })
    const { months, bands } = modelBands([month('2026-01', [['a', 10]]), month('2026-02', []), month('2026-05', [['b', 6], ['a', 3], ['c', 1]])], 2)
    expect(months).toEqual(['2026-01', '2026-05'])
    expect(bands.map(({ model }) => model)).toEqual(['a', 'b', null])
    expect(bands.map(({ spans }) => spans.map(({ from, to }) => Math.round((to - from) * 10)))).toEqual([[10, 3], [0, 6], [0, 1]])
  })
})
