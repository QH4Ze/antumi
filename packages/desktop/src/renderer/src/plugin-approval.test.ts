import { createElement } from 'react'
import { PluginInstalledRow } from './components/PluginInstalledRow'
import { describe, expect, it, vi } from 'vitest'
import { RpcError, type PluginApproval, type PluginInfo, type PluginWidenedRefusal } from '@antumi/protocol'
import { inspectionApproval, updateApproval, withApproval, withKeptData } from './plugin-approval'
import { renderToStaticMarkup } from './test-host'

const none = { antumi: [], network: [], files: [], processes: [] }
const info = (patch: Partial<PluginInfo> = {}): PluginInfo => ({ id: 'demo.plugin', version: '1.0.0', enabled: true, sources: [], pages: [], versions: ['1.0.0'], origin: { kind: 'local', path: '/p' }, problem: null, ...patch })
const widened = (payload?: PluginWidenedRefusal) => new RpcError('needs more', -32000, 'plugin-access-widened', payload)

describe('plugin approvals', () => {
  it('offers recovery only when verifiable and clears the warning after approval', () => {
    const render = (plugin: PluginInfo) => renderToStaticMarkup(createElement(PluginInstalledRow, {
      plugin, pets: [], busy: false, updating: false, status: null, marketOn: true, accessOn: true,
      devMode: false, updatable: true, run: async () => {}
    }))
    const problem = 'manifest'
    const before = render(info({ problem, manifestRecovery: 'verify' }))
    expect(before).toContain('核验并恢复')
    expect(before).not.toContain('未提供访问清单')
    expect(render(info({ problem, manifestRecovery: 'reinstall' }))).toContain('请从可信来源重新安装')
    const after = render(info({ access: { ...none, network: ['https://api.github.com'] } }))
    expect(after).toContain('https://api.github.com')
    expect(after).not.toMatch(/核验并恢复|启动失败/)
  })

  it('names what an inspection showed, the hash and the whole list included', () => {
    expect(inspectionApproval({ id: 'demo.plugin', version: '1.1.0', code: false, sources: [], pages: [], contributions: [], sha256: 'a'.repeat(64) }))
      .toEqual({ id: 'demo.plugin', version: '1.1.0', access: null, code: false, sha256: 'a'.repeat(64) })
    expect(inspectionApproval({ id: 'demo.plugin', version: '1.1.0', code: true, sources: [], pages: [], contributions: [], env: ['API_TOKEN'] }))
      .toEqual({ id: 'demo.plugin', version: '1.1.0', access: null, code: true, env: ['API_TOKEN'] })
  })

  it('names the update a row shows, and none before a version is known', () => {
    expect(updateApproval(info({ update: { availability: 'available', latestVersion: '1.1.0', checkedAt: 1, error: null, accessAdded: { ...none, code: true } } })))
      .toEqual({ id: 'demo.plugin', version: '1.1.0', added: { ...none, code: true } })
    expect(updateApproval(info())).toBeUndefined()
    expect(updateApproval(info({ update: { availability: 'current', latestVersion: '1.0.0', checkedAt: 1, error: null } }))).toBeUndefined()
  })

  it('asks about exactly what core found and approves that much on the next call', async () => {
    const calls: Array<[PluginApproval | undefined, boolean]> = []
    const added = { ...none, network: ['https://b.example.com'] }
    const call = vi.fn(async (approval: PluginApproval | undefined, acceptAccess: boolean) => {
      calls.push([approval, acceptAccess])
      if (calls.length === 1) throw widened({ version: '1.1.0', added })
      return info({ version: '1.1.0' })
    })
    const ask = vi.fn(async () => true)
    await expect(withApproval('demo.plugin', undefined, call, ask)).resolves.toMatchObject({ version: '1.1.0' })
    expect(ask).toHaveBeenCalledWith({ version: '1.1.0', added })
    expect(calls).toEqual([[undefined, false], [{ id: 'demo.plugin', version: '1.1.0', added }, true]])
  })

  it('installs nothing when the user declines, and gives up after a package keeps changing', async () => {
    const call = vi.fn(async () => { throw widened({ version: '1.1.0', added: none }) })
    await expect(withApproval('demo.plugin', undefined, call, async () => false)).resolves.toBeNull()
    expect(call).toHaveBeenCalledTimes(1)
    await expect(withApproval('demo.plugin', undefined, call, async () => true)).rejects.toMatchObject({ reason: 'plugin-access-widened' })
    expect(call).toHaveBeenCalledTimes(4)
  })

  it('takes acceptAccess on a core that names nothing, and passes any other failure through', async () => {
    const calls: boolean[] = []
    const ask = vi.fn(async () => true)
    await withApproval('demo.plugin', undefined, async (_, acceptAccess) => {
      calls.push(acceptAccess)
      if (!acceptAccess) throw widened()
      return info()
    }, ask)
    expect(ask).toHaveBeenCalledWith(null)
    expect(calls).toEqual([false, true])
    await expect(withApproval('demo.plugin', undefined, async () => { throw new RpcError('changed', -32000, 'plugin-package-changed') }, ask)).rejects.toMatchObject({ reason: 'plugin-package-changed' })
  })

  it('asks what becomes of data another plugin left, and installs only with an answer', async () => {
    const from = { kind: 'github' as const, repository: 'acme/plugins' }
    const install = vi.fn(async (keptData?: 'use' | 'delete') => {
      if (!keptData) throw new RpcError('kept data', -32000, 'plugin-kept-data', { from })
      return info()
    })
    const ask = vi.fn(async (): Promise<'use' | 'delete' | null> => 'delete')
    await expect(withKeptData(install, ask)).resolves.toMatchObject({ id: 'demo.plugin' })
    expect(ask).toHaveBeenCalledWith({ from })
    expect(install.mock.calls).toEqual([[], ['delete']])
    install.mockClear()
    await expect(withKeptData(install, async () => null)).resolves.toBeNull()
    expect(install).toHaveBeenCalledTimes(1)
    await expect(withKeptData(async () => { throw widened() }, ask)).rejects.toMatchObject({ reason: 'plugin-access-widened' })
  })
})
