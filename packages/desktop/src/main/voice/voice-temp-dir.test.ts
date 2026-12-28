import { chmod, mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { speakWithKokoro } from './kokoro-runner'
import { buildSilentTestWav } from './openai-stt-client'
import { SherpaRunner } from './sherpa-runner'

// Another user of the computer made the folder these files used to go to, as a link to one of theirs.
describe.skipIf(process.platform === 'win32')('the temporary folder of a recording or reading', () => {
  let shared: string
  let theirs: string
  beforeEach(async () => {
    shared = await mkdtemp(path.join(os.tmpdir(), 'antumi-shared-'))
    theirs = path.join(shared, 'theirs')
    await mkdir(theirs)
    await symlink(theirs, path.join(shared, 'antumi-voice'))
    vi.stubEnv('TMPDIR', shared)
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(shared, { recursive: true, force: true })
  })
  const left = async () => ({ shared: (await readdir(shared)).sort(), theirs: await readdir(theirs) })
  const untouched = { shared: ['antumi-voice', 'theirs'], theirs: [] }

  it('is one nobody else can open for a recording, and goes once it is transcribed or fails', async () => {
    const model = { dir: '/m', modelFile: '/m/model.onnx', tokensFile: '/m/tokens.txt' }
    const runtime = { executable: '/rt/sherpa', binDir: '/rt', libDir: null }
    const modes: number[] = []
    for (const code of [0, 1]) {
      const runner = new SherpaRunner({ platform: 'linux', exec: async (_exe, args) => {
        const file = args.at(-1)!
        expect((await left()).theirs).toEqual([])
        modes.push((await stat(path.dirname(file))).mode & 0o777, (await stat(file)).mode & 0o777)
        return { code, stdout: '{"text":"好"}\n', stderr: '', timedOut: false }
      } })
      expect((await runner.transcribe(runtime, model, buildSilentTestWav(50), 'auto')).ok).toBe(code === 0)
      expect(await left()).toEqual(untouched)
    }
    expect(modes).toEqual([0o700, 0o600, 0o700, 0o600])
  })

  it('is the same for a reading', async () => {
    const executable = path.join(theirs, '..', 'speak.sh')
    await writeFile(executable, '#!/bin/sh\nfor each in "$@"; do case "$each" in --output-filename=*) printf "%s" "${each#*=}" > "${each#*=}";; esac; done\n')
    await chmod(executable, 0o755)
    const model = { dir: '/m', model: 'm', voices: 'v', tokens: 't', lexicons: [], rules: [] }
    const said = await speakWithKokoro({ runtime: { executable, binDir: shared, libDir: null }, model }, 0, 'Hello', 'linux', new AbortController().signal)
    expect(said.ok && path.basename(path.dirname(Buffer.from(said.audio).toString()))).toMatch(/^antumi-voice-.+/)
    await rm(executable)
    expect(await left()).toEqual(untouched)
  })
})
