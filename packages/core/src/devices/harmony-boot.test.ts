import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bootInstance, shutdownInstance } from './harmony-boot'
import { EmulatorTool } from './harmony-deveco'
import { Hdc } from './harmony-hdc'

class FakeHdc extends Hdc {
  up: { target: string; name: string; started: boolean }[] = []
  readonly asked: string[] = []
  constructor() { super('hdc', {}) }
  override async run(args: readonly string[]): Promise<string> {
    this.asked.push(args.join(' '))
    if (args[0] === 'list') return this.up.map(({ target }) => `${target}\t\tTCP\tConnected\tlocalhost\thdc`).join('\n')
    const device = this.up.find(({ target }) => target === args[1])
    return args[3]?.includes('hvd.name') ? `${device?.name}\n` : args[3]?.includes('boot.completed') ? `${device?.started}\n` : ''
  }
}

// DevEco Studio's emulator program, whose instances are a file and whose emulators do nothing.
describe.skipIf(process.platform === 'win32')('starting a HarmonyOS emulator', () => {
  const dirs: string[] = []
  // An emulator outlives whoever started it, so a pretended one is ended here.
  afterEach(() => dirs.splice(0).forEach((dir) => {
    const pid = path.join(dir, 'pid')
    try { if (existsSync(pid)) process.kill(Number(readFileSync(pid, 'utf8'))) } catch { /* ended by itself */ }
    rmSync(dir, { recursive: true, force: true })
  }))
  const signal = new AbortController().signal
  const setup = (start: string, running = false) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-hvd-'))
    dirs.push(dir)
    const image = path.join(dir, 'Sdk', 'image')
    mkdirSync(image, { recursive: true })
    mkdirSync(path.join(dir, 'My Phone', 'Log'), { recursive: true })
    const list = (isRunning: boolean) => writeFileSync(path.join(dir, 'list'), JSON.stringify([{ name: 'My Phone', isRunning: String(isRunning), instancePath: path.join(dir, 'My Phone'), imageRoot: path.join(dir, 'Sdk'), imageSubPath: 'image', 'os.osVersion': 'HarmonyOS 7.0.0(26.0.0)' }]))
    list(running)
    const file = path.join(dir, 'Emulator')
    writeFileSync(file, `#!/bin/sh\ncd "${dir}"\nif [ "$1" = -list ]; then cat list; exit; fi\necho "$@" >> calls\nif [ "$1" = -stop ]; then sed 's/true/false/' list > next; mv next list; echo "Stop emulator $2 successfully"; exit; fi\n${start}\n`, { mode: 0o755 })
    return { dir, image, list, hdc: new FakeHdc(), emulator: new EmulatorTool(file, process.env), calls: () => { try { return readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') } catch { return [] } } }
  }
  const phone = { target: '127.0.0.1:5555', name: 'My Phone', started: true }

  it('starts it without a window and waits until the system has started', async () => {
    const { dir, hdc, emulator, calls } = setup('echo $$ > pid; exec sleep 3')
    hdc.up = [{ ...phone, name: 'Other' }, { ...phone, target: '127.0.0.1:5557', started: false }]
    let up = false
    const booting = bootInstance({ hdc, emulator, name: 'My Phone', dir, signal, pollMs: 5 }).then(() => { up = true })
    await expect.poll(calls, { timeout: 5_000 }).toEqual([`-start My Phone -instancePath ${dir} -imageRoot ${path.join(dir, 'Sdk')} -noWindow`])
    expect(up).toBe(false)
    hdc.up[1]!.started = true
    await booting
  })

  it('waits for one that is starting already, and offers its port to an hdc that has not seen it', async () => {
    const { dir, hdc, emulator, calls } = setup('', true)
    writeFileSync(path.join(dir, 'My Phone', 'Log', 'qemu.log'), 'I [express_bridge.c(bridge_socket_listen:117)] listen bridge socket port 5555\nI [express_bridge.c(bridge_socket_listen:117)] listen bridge socket port 5557\n')
    const booting = bootInstance({ hdc, emulator, name: 'My Phone', dir, signal, pollMs: 5 })
    await expect.poll(() => hdc.asked).toContain('tconn 127.0.0.1:5557')
    hdc.up = [phone]
    await booting
    expect(calls()).toEqual([])
  })

  it('says at once that its system is not downloaded', async () => {
    const { dir, image, hdc, emulator, calls } = setup('')
    rmSync(image, { recursive: true })
    await expect(bootInstance({ hdc, emulator, name: 'My Phone', dir, signal })).rejects.toThrow('HarmonyOS 7.0.0）还没有下载')
    await expect(bootInstance({ hdc, emulator, name: 'Nope', dir, signal })).rejects.toThrow('已经被删除')
    expect(calls()).toEqual([])
  })

  it('says why it ended, and leaves none behind that is not wanted any more', async () => {
    const failing = setup('echo "Not enough memory"; exit 1')
    await expect(bootInstance({ ...failing, name: 'My Phone', signal, pollMs: 20 })).rejects.toThrow('Not enough memory')
    const { dir, hdc, emulator, calls } = setup('echo $$ > pid; exec sleep 3')
    const abort = new AbortController()
    const booting = bootInstance({ hdc, emulator, name: 'My Phone', dir, signal: abort.signal, pollMs: 5 })
    await expect.poll(calls, { timeout: 5_000 }).toHaveLength(1)
    abort.abort(new Error('已取消启动'))
    await expect(booting).rejects.toThrow('已取消启动')
    expect(calls().at(-1)).toBe('-stop My Phone')
  })

  it('shuts one down and waits until it is gone', async () => {
    const { emulator, calls, list } = setup('', true)
    await shutdownInstance(emulator, 'My Phone', { pollMs: 5 })
    expect(calls()).toEqual(['-stop My Phone'])
    list(false)
    await shutdownInstance(emulator, 'My Phone')
    expect(calls()).toHaveLength(1)
  })
})
