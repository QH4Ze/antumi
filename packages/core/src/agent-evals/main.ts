import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { stopEveryCli } from './cli-host'
import { passRate, reportText, tally } from './report'
import { runScenario, type RunOutcome } from './scenario-run'
import { SCENARIOS } from './scenarios'

const USAGE = `用法：pnpm eval:agents [选项]
  --list                 只列出场景，不运行
  --filter <文字>        只跑名字或行为里含这段文字的，可以给多个
  --runs <次数>          每个场景跑几次，默认 2
  --model <模型>         默认 haiku
  --parallel <个数>      同时跑几个，默认 2
  --timeout <秒>         单次运行的时限，默认 300
  --max-turns <次数>     单轮里模型最多来回几次，默认 30
  --min-pass-rate <0-100>  总通过率低于它，或有运行没能跑成，就以非 0 退出`

const { values } = parseArgs({
  // pnpm hands on the -- before its own script's arguments.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    help: { type: 'boolean' }, list: { type: 'boolean' }, filter: { type: 'string', multiple: true },
    runs: { type: 'string', default: '2' }, model: { type: 'string', default: 'haiku' }, parallel: { type: 'string', default: '2' },
    timeout: { type: 'string', default: '300' }, 'max-turns': { type: 'string', default: '30' }, 'min-pass-rate': { type: 'string' }
  }
})

function count(name: string, value: string, most = Number.MAX_SAFE_INTEGER): number {
  const read = Number(value)
  if (!Number.isInteger(read) || read < 1 || read > most) throw new Error(`--${name} 要是 1 以上的整数${most === Number.MAX_SAFE_INTEGER ? '' : `，最多 ${most}`}`)
  return read
}

async function evaluate(): Promise<number> {
  const { filter } = values
  const chosen = SCENARIOS.filter((scenario) => !filter || filter.some((text) => scenario.name.includes(text) || scenario.behaviour.includes(text)))
  if (values.help) { console.log(USAGE); return 0 }
  if (values.list) { for (const { name, behaviour, expects } of chosen) console.log(`${name}（${behaviour}）：${expects}`); return 0 }
  if (chosen.length === 0) throw new Error('没有名字对得上的场景，用 --list 看有哪些')
  const runs = count('runs', values.runs)
  const limits = { model: values.model, timeoutMs: count('timeout', values.timeout) * 1000, maxTurns: count('max-turns', values['max-turns']) }
  const least = values['min-pass-rate'] === undefined ? null : Number(values['min-pass-rate'])
  if (least !== null && !(least >= 0 && least <= 100)) throw new Error('--min-pass-rate 要在 0 到 100 之间')
  const version = execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim()

  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'antumi-agent-evals-')))
  const startedAt = Date.now()
  const queue = chosen.flatMap((scenario) => Array.from({ length: runs }, (_, at) => ({ scenario, nth: at + 1 })))
  const outcomes: RunOutcome[] = []
  console.log(`${chosen.length} 个场景，共 ${queue.length} 次；${version}，${limits.model}。记录在 ${dir}`)
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { scenario, nth } = next
      const runDir = path.join(dir, `${scenario.name}-${nth}`)
      mkdirSync(runDir)
      const outcome = await runScenario(scenario, runDir, limits)
      outcomes.push(outcome)
      const said = outcome.broken !== null ? `没跑成：${outcome.broken}` : outcome.shortfalls.length ? `没通过：${outcome.shortfalls.join('；')}` : '通过'
      console.log(`${scenario.name} #${nth}　${said}（${Math.round(outcome.durationMs / 1000)} 秒）`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(count('parallel', values.parallel, 8), queue.length) }, work))

  const report = reportText({ agent: 'Claude Code', version, model: limits.model, dir, startedAt, durationMs: Date.now() - startedAt }, chosen, outcomes)
  writeFileSync(path.join(dir, 'report.md'), report)
  writeFileSync(path.join(dir, 'outcomes.json'), JSON.stringify(outcomes, null, 2))
  console.log(`\n${report}`)
  if (least === null) return 0
  const counted = tally(outcomes)
  return counted.broken || (passRate(counted) ?? 0) * 100 < least ? 1 : 0
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { stopEveryCli(); process.exit(130) })
try {
  // Services of a run may still hold timers.
  process.exit(await evaluate())
} catch (error) {
  stopEveryCli()
  console.error(error instanceof Error ? error.message : error)
  process.exit(2)
}
