import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Adb } from './android-adb'
import { bootAvd, emulatorArguments, shutdownAvd } from './android-boot'

// An adb whose emulators are a list, with the console's answer to `emu avd name`.
class FakeAdb extends Adb {
  running: { serial: string; avd: string; ready: boolean; started: boolean }[] = []
  readonly asked: string[] = []

  constructor() {
    super('adb', process.env)
  }

  override async run(args: readonly string[]): Promise<string> {
    if (args[0] === 'devices') return this.running.map(({ serial, ready }) => `${serial}\t${ready ? 'device' : 'offline'}`).join('\n')
    const [, serial, ...rest] = args
    const emulator = this.running.find((candidate) => candidate.serial === serial)
    this.asked.push(rest.join(' '))
    if (rest.join(' ') === 'emu avd name') return `${emulator?.avd}\r\nOK\r\n`
    if (rest.join(' ') === 'emu kill') this.running = this.running.filter((candidate) => candidate !== emulator)
    if (rest[1] === 'getprop sys.boot_completed') return emulator?.started ? '1\n' : '\n'
    return ''
  }
}

describe.skipIf(process.platform === 'win32')('starting an Android emulator', () => {
  const dirs: string[] = []
  const program = (script: string) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-avd-'))
    dirs.push(dir)
    const emulator = path.join(dir, 'emulator')
    writeFileSync(emulator, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    return { emulator, dir }
  }
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))
  const signal = new AbortController().signal

  it('asks for no window and leaves the saved state alone', () => {
    expect(emulatorArguments('Pixel_7', 'linux')).toEqual(['-avd', 'Pixel_7', '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot-save'])
    expect(emulatorArguments('Pixel_7', 'darwin')).toEqual(expect.arrayContaining(['-gpu', 'host']))
  })

  it('waits until Android itself has started', async () => {
    const adb = new FakeAdb()
    const { emulator, dir } = program('sleep 5')
    const booting = bootAvd({ adb, emulator, avd: 'a', dir, signal, pollMs: 5 })
    let up = false
    void booting.then(() => { up = true })
    adb.running = [{ serial: 'emulator-5554', avd: 'other', ready: true, started: true }, { serial: 'emulator-5556', avd: 'a', ready: true, started: false }]
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(up).toBe(false)
    adb.running[1]!.started = true
    await booting
    expect(adb.asked).not.toContain('emu kill')
  })

  it('starts nothing for one that is up already', async () => {
    const adb = new FakeAdb()
    const { emulator, dir } = program('touch "$(dirname "$0")/ran"')
    adb.running = [{ serial: 'emulator-5554', avd: 'a', ready: true, started: true }]
    await bootAvd({ adb, emulator, avd: 'a', dir, signal, pollMs: 5 })
    expect(existsSync(path.join(dir, 'ran'))).toBe(false)
  })

  it('says why the emulator gave up', async () => {
    const { emulator, dir } = program('echo "INFO | hello"; echo "FATAL | Not enough space to create userdata partition"; exit 1')
    await expect(bootAvd({ adb: new FakeAdb(), emulator, avd: 'a', dir, signal, pollMs: 5 })).rejects.toThrow('Not enough space')
  })

  it('leaves none behind that is no longer wanted', async () => {
    const adb = new FakeAdb()
    const { emulator, dir } = program('sleep 5')
    const abort = new AbortController()
    const booting = bootAvd({ adb, emulator, avd: 'a', dir, signal: abort.signal, pollMs: 5 })
    adb.running = [{ serial: 'emulator-5554', avd: 'a', ready: false, started: false }]
    setTimeout(() => abort.abort(new Error('cancelled')), 100)
    await expect(booting).rejects.toThrow()
    expect(adb.running).toEqual([])
  })

  it('shuts down that emulator alone', async () => {
    const adb = new FakeAdb()
    adb.running = [{ serial: 'emulator-5554', avd: 'b', ready: true, started: true }, { serial: 'emulator-5556', avd: 'a', ready: true, started: true }]
    await shutdownAvd(adb, 'a', { pollMs: 1 })
    expect(adb.running.map(({ avd }) => avd)).toEqual(['b'])
    await shutdownAvd(adb, 'a')
  })
})
