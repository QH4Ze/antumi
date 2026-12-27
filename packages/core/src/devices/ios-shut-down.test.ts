import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { onShutDown } from './ios-shut-down'

let folder = ''
beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'antumi-simulator-')) })
afterEach(() => rmSync(folder, { recursive: true }))

it('tells when the simulator shuts down, not when its record changes otherwise', async () => {
  let state = 'Booted'
  const stateOf = vi.fn(async () => state)
  const ended = vi.fn()
  const stop = onShutDown('U', { stateOf }, ended, folder)
  // Written again until heard: a watch just begun can miss the first on a busy computer.
  await vi.waitFor(() => {
    writeFileSync(path.join(folder, 'device.plist'), 'renamed')
    expect(stateOf).toHaveBeenCalled()
  }, { timeout: 10_000, interval: 800 })
  expect(ended).not.toHaveBeenCalled()
  state = 'Shutting Down'
  writeFileSync(path.join(folder, 'device.plist'), 'over')
  await vi.waitFor(() => expect(ended).toHaveBeenCalled(), 5_000)
  stop()
}, 20_000)

it('does without a folder it cannot find', () => {
  onShutDown('U', { stateOf: async () => null }, () => {}, path.join(folder, 'none'))()
})
