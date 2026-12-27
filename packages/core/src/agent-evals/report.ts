import type { RunOutcome } from './scenario-run'
import type { Scenario } from './scenario'

export type Session = { agent: string; version: string; model: string; dir: string; startedAt: number; durationMs: number }
type Tally = { passed: number; judged: number; broken: number }

export function tally(outcomes: readonly RunOutcome[]): Tally {
  const judged = outcomes.flatMap((outcome) => outcome.broken === null ? [outcome] : [])
  return { passed: judged.filter((outcome) => outcome.shortfalls.length === 0).length, judged: judged.length, broken: outcomes.length - judged.length }
}

// Null where nothing was judged, which is neither a pass nor a fail.
export const passRate = ({ passed, judged }: Tally): number | null => judged ? passed / judged : null

const rate = (counted: Tally) => {
  const share = passRate(counted)
  return share === null ? '—' : `${Math.round(share * 100)}%（${counted.passed}/${counted.judged}）`
}
const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|')
const row = (...cells: string[]) => `| ${cells.map(cell).join(' | ')} |`
const seconds = (ms: number) => `${Math.round(ms / 1000)} 秒`

export function reportText(session: Session, scenarios: readonly Scenario[], outcomes: readonly RunOutcome[]): string {
  const of = (chosen: readonly Scenario[]) => outcomes.filter((outcome) => chosen.some((scenario) => scenario.name === outcome.scenario))
  const costs = outcomes.flatMap(({ metering }) => metering.costUsd ?? [])
  const total = (pick: (outcome: RunOutcome) => number) => outcomes.reduce((sum, outcome) => sum + pick(outcome), 0)
  const models = [...new Set(outcomes.flatMap(({ metering }) => metering.model ?? []))]
  const behaviours = [...new Set(scenarios.map((scenario) => scenario.behaviour))]
  const short = outcomes.flatMap((outcome) => outcome.broken === null && outcome.shortfalls.length ? [{ ...outcome, why: outcome.shortfalls.join('；') }] : [])
  const broken = outcomes.flatMap((outcome) => outcome.broken === null ? [] : [{ ...outcome, why: outcome.broken }])
  const listed = (title: string, runs: readonly { scenario: string; why: string; dir: string }[]) =>
    runs.length ? [`## ${title}`, '', ...runs.map((run) => `- ${run.scenario}：${run.why}\n  ${run.dir}`), ''] : []
  return [
    '# 智能体行为评测',
    '',
    `- 智能体：${session.agent} ${session.version}，模型 ${session.model}${models.length ? `（${models.join('、')}）` : ''}`,
    `- 时间：${new Date(session.startedAt).toLocaleString('zh-CN', { hour12: false })}，总耗时 ${seconds(session.durationMs)}`,
    `- 运行：${outcomes.length} 次，通过率 ${rate(tally(outcomes))}，没能跑成 ${tally(outcomes).broken} 次（不计入通过率）`,
    `- 用量：输入 ${total(({ metering }) => metering.inputTokens)}、输出 ${total(({ metering }) => metering.outputTokens)} token${costs.length ? `，按 CLI 报的价约 $${costs.reduce((sum, cost) => sum + cost, 0).toFixed(3)}` : ''}`,
    `- 转录和工具调用记录：${session.dir}`,
    '',
    '## 按行为',
    '',
    row('行为', '通过率', '没跑成'), row('---', '---', '---'),
    ...behaviours.map((behaviour) => { const counted = tally(of(scenarios.filter((each) => each.behaviour === behaviour))); return row(behaviour, rate(counted), String(counted.broken)) }),
    '',
    '## 按场景',
    '',
    row('场景', '期望', '通过率', '没跑成'), row('---', '---', '---', '---'),
    ...scenarios.map((scenario) => { const counted = tally(of([scenario])); return row(scenario.name, scenario.expects, rate(counted), String(counted.broken)) }),
    '',
    ...listed('没通过的', short),
    ...listed('没能跑成的', broken)
  ].join('\n')
}
