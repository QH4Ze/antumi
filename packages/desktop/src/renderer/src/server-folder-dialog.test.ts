import { describe, expect, it } from 'vitest'
import { askServerFolder, choosable, loadServerFolder, parentFolder, pathSteps, resolveServerStartFolder, useServerFolderDialog } from './server-folder-dialog'

describe('server folder dialog', () => {
  it('goes up to the root and no further', () => {
    expect(parentFolder('/home/dev/project')).toBe('/home/dev')
    expect(parentFolder('/home/dev/')).toBe('/home')
    expect(parentFolder('/home')).toBe('/')
    expect(parentFolder('/')).toBeNull()
    expect(parentFolder('relative')).toBeNull()
  })

  it('names every folder from the root down', () => {
    expect(pathSteps('/home/dev')).toEqual([['/', '/'], ['home', '/home'], ['dev', '/home/dev']])
    expect(pathSteps('/')).toEqual([['/', '/']])
  })

  it('chooses files only of the extensions asked for', () => {
    expect(choosable('plugin.ZIP', ['zip'])).toBe(true)
    expect(choosable('plugin.tar', ['zip'])).toBe(false)
    expect(choosable('plugin.zip', undefined)).toBe(false)
  })

  it('answers with the path chosen, and declines a question asked over', async () => {
    const first = askServerFolder({ host: 'ssh:dev@box', title: 'a' })
    const second = askServerFolder({ host: 'ssh:dev@box', files: ['zip'] })
    expect(await first).toBeNull()
    expect(useServerFolderDialog.getState().asking?.files).toEqual(['zip'])
    useServerFolderDialog.getState().asking?.answer('/home/dev/plugin.zip')
    expect(await second).toBe('/home/dev/plugin.zip')
    expect(useServerFolderDialog.getState().asking).toBeNull()
  })

  it('reports disconnected state without hanging and loads once rpc reconnects', async () => {
    expect(await loadServerFolder(null, '/home/dev')).toEqual({ status: 'disconnected', path: '/home/dev' })
    expect(await resolveServerStartFolder(null, '/home/dev')).toBeNull()

    const resolveRpc = { call: async () => ({ path: '/home/dev', kind: 'directory' }) }
    const listRpc = {
      call: async () => ({
        entries: [{ name: 'app', path: '/home/dev/app', kind: 'directory' as const, symlink: false }],
        truncated: false
      })
    }
    expect(await resolveServerStartFolder(resolveRpc, '/home/dev')).toBe('/home/dev')
    expect(await loadServerFolder(listRpc, '/home/dev')).toEqual({
      status: 'ready',
      path: '/home/dev',
      entries: [{ name: 'app', path: '/home/dev/app', kind: 'directory', symlink: false }],
      truncated: false
    })

    const failingRpc = { call: async () => { throw new Error('EACCES') } }
    expect(await loadServerFolder(failingRpc, '/root')).toEqual({ status: 'error', path: '/root', error: 'EACCES' })
  })
})
