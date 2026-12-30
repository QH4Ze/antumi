import { afterEach, describe, expect, it, vi } from 'vitest'
import { rereadLoginPath } from './login-path'

describe.skipIf(process.platform === 'win32')('rereadLoginPath', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('puts the shell\'s directories first and keeps what only core had', async () => {
    const ask = vi.fn(async () => ({ path: '/nvm/v24/bin:/usr/bin', interactive: true }))
    const env = { SHELL: '/bin/zsh', PATH: '/mine:/usr/bin', ELECTRON_RUN_AS_NODE: '1' }
    expect(await rereadLoginPath(env, 'darwin', ask)).toBe('/nvm/v24/bin:/usr/bin:/mine')
    expect(ask).toHaveBeenCalledWith('/bin/zsh', { SHELL: '/bin/zsh', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' })
  })

  it('only adds to the PATH when the rc file was not read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await rereadLoginPath({ PATH: '/nvm/v24/bin:/usr/bin' }, 'darwin', async () => ({ path: '/usr/bin:/new', interactive: false }))).toBe('/nvm/v24/bin:/usr/bin:/new')
    expect(await rereadLoginPath({ PATH: '/usr/bin' }, 'darwin', async () => null)).toBe('/usr/bin')
  })

  it('leaves Windows alone', async () => {
    const ask = vi.fn(async () => null)
    expect(await rereadLoginPath({ PATH: 'C:\\bin' }, 'win32', ask)).toBe('C:\\bin')
    expect(ask).not.toHaveBeenCalled()
  })
})
