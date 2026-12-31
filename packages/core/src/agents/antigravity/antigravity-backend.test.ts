import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeTestNodeCommand } from '../../test-node-command'
import { clearAgyCliProbeCache, detectAgyCli } from './antigravity-backend'

describe('detectAgyCli', () => {
  let root: string | undefined
  afterEach(() => {
    clearAgyCliProbeCache()
    if (root) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it('keeps a failed probe for a short while, then tries again after the cache is cleared', async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'agy-probe-'))
    const countFile = path.join(root, 'count')
    writeFileSync(countFile, '')
    writeTestNodeCommand(root, 'agy', `require('node:fs').appendFileSync(${JSON.stringify(countFile)}, 'probe\\n'); process.exit(1)`)
    const pathEnv = root
    const first = await detectAgyCli(pathEnv)
    expect(first).toMatchObject({ version: null, supportsAcp: false })
    const afterFirst = readFileSync(countFile, 'utf8').trim().split('\n').filter(Boolean).length
    expect(afterFirst).toBeGreaterThan(0)
    await detectAgyCli(pathEnv)
    expect(readFileSync(countFile, 'utf8').trim().split('\n').filter(Boolean).length).toBe(afterFirst)
    clearAgyCliProbeCache()
    await detectAgyCli(pathEnv)
    expect(readFileSync(countFile, 'utf8').trim().split('\n').filter(Boolean).length).toBe(afterFirst * 2)
  })
})
