import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { quotaVerdict, type AgentUsage, type UsageWindow } from '@antumi/protocol'
import { createOpenCodeUsage, NO_QUOTA_COOLDOWN_MS, parseOpenCodeUsage } from './opencode-usage'

const Invocation = z.object({
  args: z.array(z.string()),
  cwd: z.string(),
  dir: z.array(z.string()),
  autoupdate: z.string().nullable().optional()
})

const originalPath = process.env.PATH
const originalLog = process.env.ANTUMI_OPENCODE_USAGE_LOG
const originalSignedOut = process.env.ANTUMI_FAKE_SIGNED_OUT

let root: string
let log: string

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

function install(api: string, version: string | null = '2.6.7'): void {
  const body = `
const fs = require('node:fs')
const args = process.argv.slice(2)
const log = process.env.ANTUMI_OPENCODE_USAGE_LOG
if (log) fs.appendFileSync(log, JSON.stringify({
  args,
  cwd: process.cwd(),
  dir: args[0] === 'api' ? fs.readdirSync(process.cwd()) : [],
  autoupdate: process.env.OPENCODE_DISABLE_AUTOUPDATE
}) + '\\n')
if (args[0] === '--version') {
  ${version === null ? 'process.exit(1)' : `console.log(${JSON.stringify(version)}); process.exit(0)`}
}
if (args[0] === 'api') {
  ${api}
}
process.exit(1)
`
  writeFileSync(path.join(root, 'opencode'), `#!/usr/bin/env node\n${body}`, { mode: 0o755 })
  process.env.PATH = `${root}${path.delimiter}${originalPath ?? ''}`
}

function invocations(): z.infer<typeof Invocation>[] {
  const raw = readFileSync(log, 'utf8').trim()
  return raw ? raw.split('\n').map((line) => Invocation.parse(JSON.parse(line))) : []
}

const account = { id: 'default', site: null, signedIn: null }

function usageOf(windows: UsageWindow[]): AgentUsage {
  return { agent: 'opencode', status: 'ok', windows, plan: 'Go', error: null, updatedAt: 0, resetCredits: null }
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'antumi-opencode-usage-test-'))
  log = path.join(root, 'invocations.jsonl')
  process.env.ANTUMI_OPENCODE_USAGE_LOG = log
  delete process.env.ANTUMI_FAKE_SIGNED_OUT
})

afterEach(() => {
  restoreEnv('PATH', originalPath)
  restoreEnv('ANTUMI_OPENCODE_USAGE_LOG', originalLog)
  restoreEnv('ANTUMI_FAKE_SIGNED_OUT', originalSignedOut)
  rmSync(root, { recursive: true, force: true })
})

describe('parseOpenCodeUsage', () => {
  const fixture = {
    location: { directory: '/somewhere' },
    data: {
      workspace: { id: 'org_1', name: 'Work', usageURL: 'https://opencode.ai/console' },
      go: {
        rolling: { percent: 0, limited: false, resetsAt: 1798226253000 },
        weekly: { percent: 3, limited: false, resetsAt: 1798416000000 },
        monthly: { percent: 2, limited: false, resetsAt: 1800277704000 }
      },
      budgets: [{ id: 'ignored', percent: 99, resetsAt: 1 }]
    }
  }

  it('maps the three Go windows and ignores budgets', () => {
    expect(parseOpenCodeUsage(fixture)).toEqual({
      signedIn: true,
      plan: 'Go',
      windows: [
        { kind: 'session', model: 'opencode-go/', usedPercent: 0, windowMinutes: 300, resetsAt: 1798226253000 },
        { kind: 'weekly', model: 'opencode-go/', usedPercent: 3, windowMinutes: 10_080, resetsAt: 1798416000000 },
        { kind: 'monthly', model: 'opencode-go/', usedPercent: 2, windowMinutes: 43_200, resetsAt: 1800277704000 }
      ]
    })
  })

  it('accepts seconds and ISO reset times, clamps percentages, and skips non-finite windows', () => {
    const reading = parseOpenCodeUsage({
      data: {
        go: {
          rolling: { percent: 150, resetsAt: 1798226253 },
          weekly: { percent: -4, resetsAt: '2026-12-31T00:00:00.000Z' },
          monthly: { percent: '2', resetsAt: 'not a date' }
        }
      }
    })
    expect(reading).toEqual({
      signedIn: true,
      plan: 'Go',
      windows: [
        { kind: 'session', model: 'opencode-go/', usedPercent: 100, windowMinutes: 300, resetsAt: 1798226253000 },
        { kind: 'weekly', model: 'opencode-go/', usedPercent: 0, windowMinutes: 10_080, resetsAt: Date.parse('2026-12-31T00:00:00.000Z') }
      ]
    })
  })

  it('drops non-positive reset times', () => {
    for (const resetsAt of [0, -1, '0', '-100']) {
      expect(parseOpenCodeUsage({
        data: { go: { rolling: { percent: 10, resetsAt } } }
      })).toMatchObject({
        signedIn: true,
        windows: [{ kind: 'session', resetsAt: null }]
      })
    }
  })

  it('marks limited false at 100% only when the service says so', () => {
    const reading = parseOpenCodeUsage({
      data: {
        go: {
          rolling: { percent: 100, limited: false, resetsAt: null },
          weekly: { percent: 100, limited: true, resetsAt: null },
          monthly: { percent: 100, resetsAt: null }
        }
      }
    })
    expect(reading.signedIn).toBe(true)
    if (!reading.signedIn) return
    expect(reading.windows[0]).toMatchObject({ limited: false })
    expect('limited' in (reading.windows[1] ?? {})).toBe(false)
    expect('limited' in (reading.windows[2] ?? {})).toBe(false)
  })

  it('returns signed out for data null and an empty reading for unsupported shapes', () => {
    expect(parseOpenCodeUsage({ data: null })).toEqual({ signedIn: false })
    expect(parseOpenCodeUsage({ data: {} })).toEqual({ signedIn: true, windows: [], plan: null })
    expect(parseOpenCodeUsage({ data: { go: 'nope' } })).toEqual({ signedIn: true, windows: [], plan: null })
    for (const raw of [null, undefined, 'not json', '[]', {}, { data: 'nope' }, { data: [] }]) {
      expect(parseOpenCodeUsage(raw)).toEqual({ signedIn: true, windows: [], plan: null })
    }
  })
})

describe('quotaVerdict for OpenCode Go windows', () => {
  const read = (limited?: boolean) => {
    const reading = parseOpenCodeUsage({
      data: { go: { rolling: { percent: 100, ...(limited === undefined ? {} : { limited }), resetsAt: null } } }
    })
    if (!reading.signedIn) throw new Error('expected a signed-in reading')
    return usageOf(reading.windows)
  }

  it('applies only to opencode-go models and keeps limited false tight', () => {
    const tight = read(false)
    expect(quotaVerdict(tight, 1, 'opencode-go/glm-5.3').state).toBe('tight')
    expect(quotaVerdict(tight, 1, 'anthropic/claude-sonnet-4').state).toBe('unknown')
    expect(quotaVerdict(tight, 1).state).toBe('unknown')
    const exhausted = read()
    expect(quotaVerdict(exhausted, 1, 'opencode-go/glm-5.3').state).toBe('exhausted')
    expect(quotaVerdict(exhausted, 1, 'openai/gpt-5').state).toBe('unknown')
    expect(quotaVerdict(exhausted, 1).state).toBe('unknown')
  })
})

describe.skipIf(process.platform === 'win32')('readOpenCodeUsage', () => {
  it('calls the experimental endpoint from an empty temp directory and cleans it up', async () => {
    install("console.log(JSON.stringify({ data: { go: { rolling: { percent: 12, limited: false, resetsAt: 1798226253000 } } } })); process.exit(0)")
    const reading = await createOpenCodeUsage()()
    expect(reading).toMatchObject({
      signedIn: true,
      plan: 'Go',
      windows: [{ kind: 'session', model: 'opencode-go/', usedPercent: 12, windowMinutes: 300, resetsAt: 1798226253000 }]
    })
    const calls = invocations()
    expect(calls.map((call) => call.args)).toEqual([
      ['--version'],
      ['api', '--standalone', 'GET', '/api/experimental/usage/limits']
    ])
    const api = calls[1]
    expect(api?.autoupdate).toBe('1')
    expect(path.basename(api?.cwd ?? '')).toMatch(/^antumi-opencode-usage-/)
    expect(api?.dir).toEqual([])
    expect(existsSync(api?.cwd ?? '')).toBe(false)
  })

  it('skips opencode when missing, old, or its version is unreadable', async () => {
    const empty = path.join(root, 'empty')
    mkdirSync(empty)
    process.env.PATH = empty
    expect(await createOpenCodeUsage()()).toEqual({ signedIn: false })

    install('', '1.18.31')
    expect(await createOpenCodeUsage()()).toEqual({ signedIn: false })
    expect(invocations().map((call) => call.args)).toEqual([['--version']])

    writeFileSync(log, '')
    install('', null)
    expect(await createOpenCodeUsage()()).toEqual({ signedIn: false })
    expect(invocations().map((call) => call.args)).toEqual([['--version']])
  })

  it('backs off for an hour after data null, and a manual refresh bypasses and clears the cooldown', async () => {
    let clock = 1_000_000_000
    install(`
if (process.env.ANTUMI_FAKE_SIGNED_OUT === '1') { console.log(JSON.stringify({ data: null })); process.exit(0) }
console.log(JSON.stringify({ data: { go: { rolling: { percent: 5, limited: false, resetsAt: null } } } }))
process.exit(0)
`)
    const read = createOpenCodeUsage(() => clock)
    process.env.ANTUMI_FAKE_SIGNED_OUT = '1'
    expect(await read(undefined, account)).toEqual({ signedIn: false })
    expect(invocations()).toHaveLength(2)

    clock += 30 * 60_000
    expect(await read(undefined, account)).toEqual({ signedIn: false })
    expect(invocations()).toHaveLength(2)

    expect(await read(undefined, { ...account, manual: true })).toEqual({ signedIn: false })
    expect(invocations()).toHaveLength(4)

    clock += 30 * 60_000
    expect(await read(undefined, account)).toEqual({ signedIn: false })
    expect(invocations()).toHaveLength(4)
    expect(NO_QUOTA_COOLDOWN_MS).toBe(60 * 60_000)

    delete process.env.ANTUMI_FAKE_SIGNED_OUT
    clock += 30 * 60_000
    expect(await read(undefined, { ...account, manual: true })).toMatchObject({ signedIn: true, plan: 'Go' })
    expect(invocations()).toHaveLength(6)

    clock += 1
    expect(await read(undefined, account)).toMatchObject({ signedIn: true, plan: 'Go' })
    expect(invocations()).toHaveLength(8)
  })

  it('probes again after an hour of signed-out cooldown without a manual refresh', async () => {
    let clock = 1_000_000_000
    install(`
if (process.env.ANTUMI_FAKE_SIGNED_OUT === '1') { console.log(JSON.stringify({ data: null })); process.exit(0) }
console.log(JSON.stringify({ data: { go: { rolling: { percent: 5, limited: false, resetsAt: null } } } }))
process.exit(0)
`)
    const read = createOpenCodeUsage(() => clock)
    process.env.ANTUMI_FAKE_SIGNED_OUT = '1'
    expect(await read(undefined, account)).toEqual({ signedIn: false })
    expect(invocations()).toHaveLength(2)
    expect(NO_QUOTA_COOLDOWN_MS).toBeGreaterThanOrEqual(60 * 60_000)

    clock += NO_QUOTA_COOLDOWN_MS - 1
    expect(await read(undefined, account)).toEqual({ signedIn: false })
    expect(invocations()).toHaveLength(2)

    delete process.env.ANTUMI_FAKE_SIGNED_OUT
    clock += 1
    expect(await read(undefined, account)).toMatchObject({ signedIn: true, plan: 'Go' })
    expect(invocations()).toHaveLength(4)
  })

  it.each([
    ['404', "console.error('HTTP 404 Not Found'); process.exit(1)"],
    ['405', "console.error('HTTP 405 Method Not Allowed'); process.exit(1)"],
    ['501', "console.error('HTTP 501 Not Implemented'); process.exit(1)"],
    ['unknown command', "console.error(\"error: unknown command 'api'\"); process.exit(1)"],
    ['empty output', 'process.exit(0)'],
    ['malformed JSON', "console.log('not json'); process.exit(0)"],
    ['null output', "console.log('null'); process.exit(0)"],
    ['array output', "console.log('[]'); process.exit(0)"],
    ['missing data', "console.log('{}'); process.exit(0)"],
    ['non-object data', "console.log(JSON.stringify({ data: 'nope' })); process.exit(0)"]
  ])('degrades silently on %s', async (_label, api) => {
    install(api)
    expect(await createOpenCodeUsage()()).toEqual({ signedIn: true, windows: [], plan: null })
  })

  it.each([
    ['no Go subscription', "console.log(JSON.stringify({ data: { workspace: { id: 'org_1' }, budgets: [] } })); process.exit(0)"],
    ['a version without the endpoint', "console.error('HTTP 404 Not Found'); process.exit(1)"]
  ])('rests for an hour on %s too, unless the user asks', async (_label, api) => {
    let clock = 1_000_000_000
    install(api)
    const read = createOpenCodeUsage(() => clock)
    const none = { signedIn: true, windows: [], plan: null }
    expect(await read(undefined, account)).toEqual(none)
    clock += NO_QUOTA_COOLDOWN_MS - 1
    expect(await read(undefined, account)).toEqual(none)
    expect(invocations()).toHaveLength(2)
    expect(await read(undefined, { ...account, manual: true })).toEqual(none)
    expect(invocations()).toHaveLength(4)
    clock += NO_QUOTA_COOLDOWN_MS
    expect(await read(undefined, account)).toEqual(none)
    expect(invocations()).toHaveLength(6)
  })

  it.each([
    ['500', "console.error('HTTP 500 Internal Server Error'); process.exit(1)"],
    ['non-HTTP not found', "console.error('resource not found'); process.exit(1)"]
  ])('reports a %s failure only to someone whose Go quota was read, and asks again at once', async (_label, api) => {
    const read = createOpenCodeUsage(() => 1_000_000_000)
    install(api)
    expect(await read()).toEqual({ signedIn: true, windows: [], plan: null })
    install("console.log(JSON.stringify({ data: { go: { rolling: { percent: 5 } } } })); process.exit(0)")
    expect(await read()).toMatchObject({ plan: 'Go' })
    install(api)
    await expect(read()).rejects.toMatchObject({ code: 'request-failed' })
  })

  it.each([
    ['401', "console.error('HTTP 401 Unauthorized'); process.exit(1)"],
    ['401 with token not found', "console.error('HTTP 401: token not found'); process.exit(1)"]
  ])('reports a %s as an expired sign-in', async (_label, api) => {
    install(api)
    await expect(createOpenCodeUsage()()).rejects.toMatchObject({ code: 'auth-expired' })
  })
})
