import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createRpcClient, RpcRequest, type PluginInfo, type PluginInspection, type RpcConnection } from '@antumi/protocol'
import { KeptDataChoice, PluginReview, updateAfterReview } from './PluginAccessConfirm'
import { PluginAccessList } from './PluginAccessList'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
})

const inspection: PluginInspection = {
  id: 'demo.tools', version: '1.0.0', name: 'Demo', code: false, sources: [], pages: [],
  contributions: [{ kind: 'mcpServer', name: 'demo_docs' }, { kind: 'skill', name: 'skills/review' }, { kind: 'chatCommand', name: 'triage' }]
}
const drawn = (each: PluginInspection) => renderToStaticMarkup(createElement(PluginReview, { inspection: each }))

describe('PluginReview', () => {
  it('lists where MCP servers send calls, and the skills and commands beside them', () => {
    const shown = drawn({ ...inspection, mcpServers: [{ name: 'demo_docs', url: 'https://mcp.example.com/mcp' }] })
    expect(shown).toContain('https://mcp.example.com/mcp')
    expect(shown.match(/demo_docs/g)).toHaveLength(1)
    expect(shown).toContain('review')
    expect(shown).toContain('triage')
  })

  it('names the environment variables its backend reads, with or without an access list', () => {
    expect(drawn({ ...inspection, code: true, env: ['TRACKER_TOKEN'] })).toContain('TRACKER_TOKEN')
    expect(drawn({ ...inspection, access: { antumi: [], network: [], files: [], processes: [] }, env: ['TRACKER_TOKEN'] })).toContain('TRACKER_TOKEN')
  })

  it('says nothing of variables that only name folders', () => {
    expect(drawn({ ...inspection, env: ['APPDATA'] })).toBe(drawn(inspection))
  })

  it('still names the servers a core from before gives only as contributions', () => {
    expect(drawn(inspection)).toContain('demo_docs')
  })
})

describe('PluginAccessList', () => {
  it('names the variables an update adds, even when it adds nothing else', () => {
    const access = { antumi: [], network: [], files: [], processes: [], env: ['AWS_SECRET_ACCESS_KEY'] }
    expect(renderToStaticMarkup(createElement(PluginAccessList, { access, added: true }))).toContain('AWS_SECRET_ACCESS_KEY')
  })
})

describe('updateAfterReview', () => {
  const info = (version: string, latestVersion: string): PluginInfo => ({
    id: 'demo.tools', version, enabled: true, sources: [], pages: [], versions: [version], origin: { kind: 'local', path: '/p' }, problem: null,
    update: { availability: 'available', latestVersion, checkedAt: 1, error: null }
  })
  // answer: the plugins a call returns, or null for core's refusal of a changed package.
  const connection = (answer: (method: string, params: unknown) => PluginInfo | PluginInfo[] | null) => {
    const sent: Array<{ method: string; params: unknown }> = []
    const client = createRpcClient((frame) => {
      const { id, method, params } = RpcRequest.parse(JSON.parse(frame))
      sent.push({ method, params })
      const result = answer(method, params)
      client.receive(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32000, message: 'changed', data: { reason: 'plugin-package-changed' } } }) }))
    })
    const rpc: RpcConnection = { ...client, features: ['plugin-access'], close() {}, closed: new Promise(() => {}) }
    return { rpc, sent }
  }

  it('goes on with the release that came out since the row was drawn', async () => {
    const { rpc, sent } = connection((method, params) => {
      if (method === 'plugins.list') return [info('0.3.0', '0.4.1')]
      if (JSON.stringify(params).includes('0.4.0')) return null
      return info('0.4.1', '0.4.1')
    })
    await expect(updateAfterReview(rpc, info('0.3.0', '0.4.0'))).resolves.toMatchObject({ version: '0.4.1' })
    expect(sent.at(-1)).toEqual({ method: 'plugins.update', params: { id: 'demo.tools', approval: { id: 'demo.tools', version: '0.4.1' } } })
  })

  it('stops when the list names nothing newer', async () => {
    const { rpc, sent } = connection((method) => {
      if (method === 'plugins.list') return [info('0.3.0', '0.4.0')]
      return null
    })
    await expect(updateAfterReview(rpc, info('0.3.0', '0.4.0'))).rejects.toMatchObject({ reason: 'plugin-package-changed' })
    expect(sent.map((call) => call.method)).toEqual(['plugins.update', 'plugins.list'])
  })
})

describe('data another plugin left under the id', () => {
  it('is used or deleted only as the user picks: neither to begin with, and one required', () => {
    const shown = renderToStaticMarkup(createElement(KeptDataChoice, { onPick: () => {} }))
    expect(shown.match(/type="radio"/g)).toHaveLength(2)
    expect(shown.match(/required=""/g)).toHaveLength(2)
    expect(shown).not.toContain('checked')
  })
})
