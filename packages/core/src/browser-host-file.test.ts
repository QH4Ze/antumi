import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { writePrivateJson } from '@antumi/protocol/node'
import { watchBrowserHostFile } from './browser-host-file'

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'antumi-host-file-'))
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})

it('hears of the host file without polling', async () => {
  const file = path.join(root, 'browser', 'host.json')
  mkdirSync(path.dirname(file))
  const changed = vi.fn()
  const stop = watchBrowserHostFile(file, changed)
  try {
    expect(vi.getTimerCount()).toBe(0)
    await writePrivateJson(file, { port: 1 })
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), 5_000)
  } finally { stop() }
})

it('polls where the folder cannot be watched, until stopped', () => {
  const changed = vi.fn()
  const stop = watchBrowserHostFile(path.join(root, 'missing', 'host.json'), changed)
  vi.advanceTimersByTime(4_000)
  expect(changed).toHaveBeenCalledTimes(2)
  stop()
  expect(vi.getTimerCount()).toBe(0)
})
