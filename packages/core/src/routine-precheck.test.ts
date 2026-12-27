import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Rejection } from './rejection'
import { runPrecheck } from './routine-precheck'
import type { QuietRun, TerminalService } from './terminal-service'

let folder: string
beforeEach(() => { folder = mkdtempSync(path.join(os.tmpdir(), 'antumi-precheck-')) })
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const never = new AbortController().signal
const ended = (run: Partial<QuietRun>) => ({ runQuietly: vi.fn<TerminalService['runQuietly']>(async () => ({ exitCode: 0, timedOut: false, output: 'said', ...run })) })
const failing = (error: Error) => ({ runQuietly: vi.fn<TerminalService['runQuietly']>(async () => { throw error }) })

it('runs the command in the folder, for a minute unless told otherwise', async () => {
  const terminals = ended({})
  expect(await runPrecheck(terminals, { command: 'git fetch' }, folder, never)).toEqual({ kind: 'passed' })
  expect(terminals.runQuietly).toHaveBeenLastCalledWith(folder, 'git fetch', expect.objectContaining({ timeoutMs: 60_000, signal: never }))
  await runPrecheck(terminals, { command: 'git fetch', timeoutSeconds: 5 }, folder, never)
  expect(terminals.runQuietly).toHaveBeenLastCalledWith(folder, 'git fetch', expect.objectContaining({ timeoutMs: 5000 }))
})

it.each([
  ['an exit code other than 0', { exitCode: 3 }, { reason: 'precheck-not-passed', result: { exitCode: 3, timedOut: false, output: 'said' } }],
  ['running out of time, even where it then exits with 0', { exitCode: 0, timedOut: true }, { reason: 'precheck-not-passed', result: { exitCode: null, timedOut: true, output: 'said' } }],
  ['a command the shell does not find', { exitCode: 127 }, { reason: 'precheck-unavailable', result: { exitCode: 127, problem: 'command-not-found' } }],
  ['a process that never came to be', { exitCode: -1 }, { reason: 'precheck-unavailable', result: { exitCode: null, problem: 'not-started' } }]
] as const)('skips the run for %s', async (_name, run, outcome) => {
  expect(await runPrecheck(ended(run), { command: 'x' }, folder, never)).toMatchObject({ kind: 'skipped', ...outcome })
})

it('runs nothing, least of all somewhere else, where the folder is gone', async () => {
  const terminals = ended({})
  const gone = path.join(folder, 'gone')
  expect(await runPrecheck(terminals, { command: 'x' }, gone, never)).toMatchObject({ kind: 'skipped', reason: 'precheck-unavailable', result: { problem: 'folder-missing', output: gone } })
  expect(terminals.runQuietly).not.toHaveBeenCalled()
})

it('says why it could not start, and asks again where only the daemon was away', async () => {
  expect(await runPrecheck(failing(new Error('spawn EAGAIN')), { command: 'x' }, folder, never)).toMatchObject({ kind: 'skipped', reason: 'precheck-unavailable', result: { problem: 'not-started', output: 'spawn EAGAIN' } })
  expect(await runPrecheck(failing(new Rejection('daemon-unavailable')), { command: 'x' }, folder, never)).toEqual({ kind: 'again' })
  expect(await runPrecheck(ended({ exitCode: null }), { command: 'x' }, folder, never)).toEqual({ kind: 'again' })
})
