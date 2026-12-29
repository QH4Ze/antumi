import { describe, expect, it, vi } from 'vitest'
import { createPty, type PtyBinding } from './binding'

describe('createPty', () => {
  it('maps a node-pty process onto the flat binding', () => {
    let data: (s: string) => void = () => {}
    let exited: (code: number) => void = () => {}
    let serializedEnv = ''
    const native: PtyBinding = {
      connect: (_file, _args, _cwd, _cols, _rows, env, onData, onExit) => {
        serializedEnv = env
        data = onData
        exited = onExit
        return { fd: 7, pid: 42 }
      },
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(),
    }

    const pty = createPty(native).spawn('/bin/sh', ['-c', 'echo hi'], {
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      env: { A: '1', B: undefined },
    })
    const seen: string[] = []
    const codes: number[] = []
    pty.onData((s) => seen.push(s))
    pty.onExit(({ exitCode }) => codes.push(exitCode))
    data('hi')
    pty.write('x')
    pty.resize(100, 40)
    pty.kill()
    exited(0)

    expect(pty.pid).toBe(42)
    expect(seen).toEqual(['hi'])
    expect(codes).toEqual([0])
    expect(serializedEnv).toBe('A=1')
    expect(native.write).toHaveBeenCalledWith(7, 'x')
    expect(native.resize).toHaveBeenCalledWith(7, 100, 40)
    expect(native.close).toHaveBeenCalledWith(7)
  })

  it('delivers output and exit to every listener', () => {
    let data: (s: string) => void = () => {}
    let exited: (code: number) => void = () => {}
    const native: PtyBinding = {
      connect: (_file, _args, _cwd, _cols, _rows, _env, onData, onExit) => {
        data = onData
        exited = onExit
        return { fd: 3, pid: 9 }
      },
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(),
    }

    const pty = createPty(native).spawn('sh', [], { cwd: '/', cols: 1, rows: 1, env: {} })
    const first: string[] = []
    const second: string[] = []
    const firstExit: number[] = []
    const secondExit: number[] = []
    pty.onData((s) => first.push(s))
    pty.onData((s) => second.push(s))
    pty.onExit(({ exitCode }) => firstExit.push(exitCode))
    pty.onExit(({ exitCode }) => secondExit.push(exitCode))
    data('a')
    exited(3)

    expect(first).toEqual(['a'])
    expect(second).toEqual(['a'])
    expect(firstExit).toEqual([3])
    expect(secondExit).toEqual([3])
  })

  it('separates environment entries with NUL bytes so newlines in values cannot inject variables', () => {
    let serializedEnv = ''
    const native: PtyBinding = {
      connect: (_file, _args, _cwd, _cols, _rows, env) => {
        serializedEnv = env
        return { fd: 1, pid: 2 }
      },
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(),
    }
    createPty(native).spawn('sh', [], {
      cwd: '/',
      cols: 80,
      rows: 24,
      env: { SAFE: 'line1\nLD_PRELOAD=/tmp/evil.so', OK: '2', BAD: 'x\0y', 'EQ=KEY': '3' },
    })
    expect(serializedEnv.split('\0')).toEqual(['SAFE=line1\nLD_PRELOAD=/tmp/evil.so', 'OK=2'])
  })

  it('closes a descriptor once, and leaves its number alone afterwards', () => {
    const native: PtyBinding = {
      connect: () => ({ fd: 7, pid: 8 }),
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(),
    }
    const pty = createPty(native).spawn('sh', [], { cwd: '/', cols: 80, rows: 24, env: {} })
    pty.kill()
    pty.kill('SIGKILL')
    pty.write('x')
    pty.resize(100, 30)
    expect(native.close).toHaveBeenCalledTimes(1)
    expect(native.write).not.toHaveBeenCalled()
    expect(native.resize).not.toHaveBeenCalled()
  })

  it('releases the descriptor of a session that ends by itself', () => {
    let exit = (_code: number): void => {}
    const native: PtyBinding = {
      connect: (_file, _args, _cwd, _cols, _rows, _env, _onData, onExit) => {
        exit = onExit
        return { fd: 7, pid: 8 }
      },
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(),
    }
    const pty = createPty(native).spawn('sh', [], { cwd: '/', cols: 80, rows: 24, env: {} })
    const codes: number[] = []
    pty.onExit(({ exitCode }) => codes.push(exitCode))
    exit(0)
    pty.kill()
    expect(codes).toEqual([0])
    expect(native.close).toHaveBeenCalledTimes(1)
    expect(native.close).toHaveBeenCalledWith(7)
  })
})
