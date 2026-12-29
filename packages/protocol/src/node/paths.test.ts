import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { antumiHome, antumiPaths, isOpenHarmony, sshControlDir } from './paths'

describe.skipIf(process.platform === 'win32')('daemon socket path', () => {
  it('lives in the home when short enough', () => {
    expect(antumiPaths('/home/me/.antumi').daemonSocket).toBe('/home/me/.antumi/daemon-v4.sock')
  })

  it('falls back to a private per-home temp subdirectory when the home is too deep for sun_path', () => {
    const deep = `/${'nested/'.repeat(20)}antumi`
    const socket = antumiPaths(deep).daemonSocket
    const dir = path.dirname(socket)
    expect(path.dirname(dir)).toBe(os.tmpdir())
    expect(path.basename(dir)).toMatch(/^antumi-[0-9a-f]{12}$/)
    expect(path.basename(socket)).toBe('daemon-v4.sock')
    expect(socket).not.toBe(antumiPaths(`${deep}-other`).daemonSocket)
  })
})

describe('isOpenHarmony', () => {
  it('recognizes the platform name Node reports on HarmonyOS', () => {
    expect(isOpenHarmony('openharmony')).toBe(true)
    expect(isOpenHarmony('linux')).toBe(false)
  })
})

describe('ssh control dir', () => {
  it('lives in the home where unix sockets bind', () => {
    expect(sshControlDir('/home/me/.antumi')).toBe('/home/me/.antumi/ssh')
  })
})

describe('home directory', () => {
  it('takes ANTUMI_HOME where it is set', () => {
    expect(antumiHome({ ANTUMI_HOME: '/a' }, '/home/me')).toBe(path.resolve('/a'))
  })

  it('defaults to ~/.antumi', () => {
    expect(antumiHome({}, '/home/me')).toBe(path.join('/home/me', '.antumi'))
  })

  it('keeps installed skills and daemon endpoint under home', () => {
    expect(antumiPaths('/home/me/.antumi').skills).toBe(path.join('/home/me/.antumi', 'skills'))
    expect(antumiPaths('/home/me/.antumi').daemonEndpoint).toBe(path.join('/home/me/.antumi', 'daemon.json'))
  })
})
