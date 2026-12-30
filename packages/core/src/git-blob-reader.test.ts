import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitBlobReader } from './git-blob-reader'
import { writeTestNodeCommand } from './test-node-command'

describe('GitBlobReader', () => {
  let dir: string
  let reader: GitBlobReader
  const store = (data: Buffer | string): { sha: string; size: number } => {
    const file = path.join(dir, 'blob')
    writeFileSync(file, data)
    const sha = execFileSync('git', ['-C', dir, 'hash-object', '-w', file], { encoding: 'utf8' }).trim()
    return { sha, size: Buffer.byteLength(data) }
  }

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-blobs-'))
    execFileSync('git', ['init', '-q', dir])
    reader = new GitBlobReader(dir)
  })
  afterEach(async () => {
    await reader.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads blobs one after another through one process, byte for byte', async () => {
    const text = store('hello\nworld\n')
    const empty = store('')
    const binary = Buffer.from([0x0a, 0x00, 0xff, 0x0a, 0x0a])
    const raw = store(binary)
    const large = Buffer.alloc(5 * 1024 * 1024 + 3, 0x0a)
    const big = store(large)
    const [a, b, c, d] = await Promise.all([reader.read(text.sha, text.size), reader.read(empty.sha, 0), reader.read(raw.sha, raw.size), reader.read(big.sha, big.size)])
    expect(a.toString()).toBe('hello\nworld\n')
    expect(b.length).toBe(0)
    expect(c.equals(binary)).toBe(true)
    expect(d.equals(large)).toBe(true)
  })

  it('refuses a missing object or a wrong size and goes on reading', async () => {
    const text = store('notes')
    await expect(reader.read('0'.repeat(40), 1)).rejects.toThrow('missing')
    await expect(reader.read(text.sha, 99)).rejects.toThrow('not 99')
    expect((await reader.read(text.sha, text.size)).toString()).toBe('notes')
  })

  it('refuses reads once closed, and anything that is not an object id', async () => {
    await expect(reader.read('HEAD', 1)).rejects.toThrow('not an object id')
    await reader.close()
    await expect(reader.read('a'.repeat(40), 1)).rejects.toThrow('closed')
  })

  // Windows starts only a git.exe by its bare name.
  describe.skipIf(process.platform === 'win32')('closing', () => {
    // Starts a stand-in for git, and returns once it runs.
    const running = async (script: string): Promise<{ read: Promise<unknown>; ended: string }> => {
      const [started, ended] = [path.join(dir, 'started'), path.join(dir, 'ended')]
      writeTestNodeCommand(dir, 'git', `const fs = require('node:fs')
const ended = () => { fs.writeFileSync(${JSON.stringify(ended)}, ''); process.exit(0) }
${script}
fs.writeFileSync(${JSON.stringify(started)}, '')`)
      vi.stubEnv('PATH', dir)
      const read = reader.read('a'.repeat(40), 1).catch((error: unknown) => error)
      await vi.waitFor(() => expect(existsSync(started)).toBe(true), { timeout: 5000 })
      return { read, ended }
    }
    afterEach(() => { vi.unstubAllEnvs() })

    it('returns once git has let go of the repository by itself', async () => {
      const { read, ended } = await running("process.stdin.resume().on('end', () => setTimeout(ended, 200))")
      await reader.close()
      expect(existsSync(ended)).toBe(true)
      expect(await read).toMatchObject({ message: 'reader closed' })
    })

    it('does not wait on a git that never ends', async () => {
      const { ended } = await running('setTimeout(ended, 20_000)')
      const at = Date.now()
      await reader.close()
      expect(Date.now() - at).toBeLessThan(3000)
      expect(existsSync(ended)).toBe(false)
    })
  })
})
