import { expect, it } from 'vitest'
import { passRate, reportText, tally } from './report'
import type { RunOutcome } from './scenario-run'
import { SCENARIOS } from './scenarios'

it('counts runs that never got going apart from those that fell short', () => {
  const [scenario] = SCENARIOS
  if (!scenario) throw new Error('no scenario')
  const run = { scenario: scenario.name, dir: '/runs/1', durationMs: 1000, metering: { model: 'm', costUsd: 0.01, inputTokens: 10, outputTokens: 2 } }
  const outcomes: RunOutcome[] = [{ ...run, broken: null, shortfalls: [] }, { ...run, broken: null, shortfalls: ['改动了项目'] }, { ...run, broken: '超过了单次运行的时限' }]
  expect(tally(outcomes)).toEqual({ passed: 1, judged: 2, broken: 1 })
  expect(passRate(tally([]))).toBeNull()
  const text = reportText({ agent: 'Claude Code', version: '1', model: 'haiku', dir: '/runs', startedAt: 0, durationMs: 3000 }, [scenario], outcomes)
  expect(text).toContain('50%（1/2）')
  expect(text).toContain('改动了项目')
  expect(text).toContain('超过了单次运行的时限')
  expect(text).toContain('$0.030')
})
