import { describe, expect, it } from 'vitest'
import { findEmulator, Hdc, hdcProblem, parseTargets, toolProblem } from './harmony-hdc'

const TARGETS = '127.0.0.1:10055\t\tTCP\tOffline\tlocalhost\thdc\n127.0.0.1:5555\t\tTCP\tConnected\tlocalhost\thdc\n22M0223824043030\t\tUSB\tConnected\tlocalhost\thdc\n192.168.1.20:5555\t\tTCP\tConnected\tlocalhost\thdc\n'

class FakeHdc extends Hdc {
  readonly asked: string[] = []
  constructor(private readonly names: Record<string, string>, private readonly listed = TARGETS) { super('hdc', {}) }
  override async run(args: readonly string[]): Promise<string> {
    this.asked.push(args.join(' '))
    return args[0] === 'list' ? this.listed : this.names[args[1] ?? ''] ?? 'Get parameter "ohos.qemu.hvd.name" fail! errNum is:106!\n'
  }
}

describe('hdc', () => {
  it('speaks to emulators only, never to a phone', async () => {
    expect(parseTargets(TARGETS)).toEqual(['127.0.0.1:5555'])
    expect(parseTargets('[Empty]\n')).toEqual([])
    const hdc = new FakeHdc({ '127.0.0.1:5555': 'Mate 90 Pro\n' })
    expect((await findEmulator(hdc, 'Mate 90 Pro'))?.target).toBe('127.0.0.1:5555')
    expect(await findEmulator(hdc, 'Mate X8')).toBeNull()
    expect(hdc.asked.some((asked) => /22M0|192\.168/.test(asked))).toBe(false)
    expect(() => hdc.on('22M0223824043030')).toThrow()
    // Forwarded to a loopback port, it still does not call itself an emulator.
    expect(await findEmulator(new FakeHdc({}), 'Mate 90 Pro')).toBeNull()
  })

  it('finds what went wrong in answers that all end well', () => {
    expect(hdcProblem('[Fail][E001005] Device not found or connected\n')).toBe('Device not found or connected')
    expect(hdcProblem('[Fail]Connect failed\n')).toBe('Connect failed')
    expect(hdcProblem('true\n')).toBeNull()
    expect(toolProblem('error: failed to start ability.\nError Code:10104001  Error Message:The specified ability does not exist\nError cause: x\n')).toBe('The specified ability does not exist')
    expect(toolProblem('error: failed to get information and the parameters may be wrong.\n')).toBe('failed to get information and the parameters may be wrong.')
    expect(toolProblem('start ability successfully.\n')).toBeNull()
  })
})
