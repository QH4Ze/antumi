import { describe, expect, it, vi } from 'vitest'
import { PluginManifest, type AgentProfile, type AgentReadiness, type AgentUsage, type ChatCatalog, type Squad } from '@antumi/protocol'
import { pluginAgentMethods, pluginAgents } from './plugin-agents'
import { PluginHost } from './plugin-host'
import { PluginRateLimits } from './plugin-rate-limits'
import { pluginUsage } from './plugin-usage'

const profile = (patch: Partial<AgentProfile>): AgentProfile => ({
  id: '00000000-0000-4000-8000-0000000000aa', name: 'Reviewer', description: '', instructions: 'secret instructions', agent: 'codex', model: 'gpt-x', effort: null,
  modelProvider: 'my-key', capability: 'develop', delegationMode: null, skills: null, mcpServers: null, callableProfiles: [], callableSquads: [], audience: 'user',
  archivedAt: null, createdAt: 1, updatedAt: 1, ...patch
})

describe('plugin agents and usage', () => {
  it('lists the agents here, the saved agents and teams by name, nothing of their setup', () => {
    const squad = { id: 's1', name: 'Team', archivedAt: null } satisfies Pick<Squad, 'id' | 'name' | 'archivedAt'>
    const listed = pluginAgents(
      (agent) => (agent === 'claude' ? { state: 'ready', via: 'account' } : agent === 'codex' ? { state: 'disabled' } : agent === 'cursor' ? { state: 'needs-account' } : { state: 'missing' }),
      [profile({}), profile({ id: '00000000-0000-4000-8000-0000000000bb', name: 'Gone', archivedAt: 5 })],
      [{ ...squadOf(squad) }, squadOf({ id: 's2', name: 'Old', archivedAt: 3 })]
    )
    expect(listed).toEqual({
      agents: [{ kind: 'claude', label: expect.any(String), ready: true, disabled: false }, { kind: 'codex', label: expect.any(String), ready: false, disabled: true }, { kind: 'cursor', label: expect.any(String), ready: false, disabled: false }],
      saved: [{ id: profile({}).id, name: 'Reviewer', agent: 'codex', model: 'gpt-x', capability: 'develop' }],
      teams: [{ id: 's1', name: 'Team' }]
    })
    expect(JSON.stringify(listed)).not.toMatch(/secret instructions|my-key/)
  })

  it('tells the models of an agent, or of a saved one on its own provider, and starts none that is off', async () => {
    const model = (id: string, isDefault = false) => ({ id, label: id.toUpperCase(), description: null, efforts: ['high'], isDefault })
    const catalog = vi.fn(async (_agent: string, provider?: string): Promise<ChatCatalog | null> => provider ? { models: [model('own')] } : { models: [model('opus', true), model('haiku')] })
    let kept: string | null = null
    const states: Partial<Record<string, AgentReadiness>> = { claude: { state: 'ready', via: 'account' }, codex: { state: 'ready', via: 'account' }, cursor: { state: 'disabled' } }
    const host = new PluginHost()
    host.register(pluginAgentMethods({ readiness: (agent) => states[agent] ?? { state: 'missing' }, profiles: () => [profile({ model: 'own' })], squads: () => [], catalog, defaultModel: () => kept, limits: new PluginRateLimits() }))
    const manifest = PluginManifest.parse({
      id: 'acme.board', version: '1.0.0', engines: { antumi: '>=0.1.0' }, entry: { runtime: 'node', main: 'main.mjs' },
      contributes: { commands: [{ id: 'run', title: 'Run' }] }, access: { antumi: [{ scope: 'agents:read' }] }
    })
    const call = (params: object) => host.call({ manifest, signal: AbortSignal.timeout(5000) }, 'agents.models', params)
    const models = [{ id: 'opus', label: 'OPUS', description: null }, { id: 'haiku', label: 'HAIKU', description: null }]
    expect(await call({ agent: 'claude' })).toEqual({ result: { models, default: 'opus' } })
    kept = 'haiku'
    expect(await call({ agent: 'claude' })).toEqual({ result: { models, default: 'haiku' } })
    kept = 'gone'
    expect(await call({ agent: 'claude' })).toEqual({ result: { models, default: 'opus' } })
    expect(await call({ profileId: profile({}).id })).toEqual({ result: { models: [{ id: 'own', label: 'OWN', description: null }], default: 'own' } })
    expect(catalog).toHaveBeenLastCalledWith('codex', 'my-key')
    catalog.mockClear()
    for (const params of [{ agent: 'cursor' }, { agent: 'kimi' }, { profileId: '00000000-0000-4000-8000-0000000000bb' }]) expect(await call(params)).toHaveProperty('error')
    expect(catalog).not.toHaveBeenCalled()
    catalog.mockResolvedValue(null)
    expect(await call({ agent: 'claude' })).toEqual({ result: { models: [], default: null } })
  })

  it('gives quota windows without the account they were read on', () => {
    const reading: AgentUsage = {
      agent: 'claude', account: 'work@example.test', status: 'ok', plan: 'max', error: null, updatedAt: 9, resetCredits: null,
      windows: [{ kind: 'session', model: null, usedPercent: 40, windowMinutes: 300, resetsAt: 100, recentRate: { percentPerHour: 3, measuredAt: 1 } }],
      wallet: { balance: '$12', hasCredits: true, unlimited: false }
    }
    const mapped = pluginUsage([reading])
    expect(mapped).toEqual({ agents: [{ agent: 'claude', status: 'ok', plan: 'max', windows: [{ kind: 'session', model: null, usedPercent: 40, windowMinutes: 300, resetsAt: 100 }], updatedAt: 9 }] })
    expect(JSON.stringify(mapped)).not.toMatch(/work@|\$12/)
  })

  it('passes a window limited flag through only when the reading has one', () => {
    const reading: AgentUsage = {
      agent: 'opencode', status: 'ok', plan: 'Go', error: null, updatedAt: 9, resetCredits: null,
      windows: [
        { kind: 'session', model: 'opencode-go/', usedPercent: 100, windowMinutes: 300, resetsAt: null, limited: false },
        { kind: 'weekly', model: 'opencode-go/', usedPercent: 100, windowMinutes: 10_080, resetsAt: null }
      ]
    }
    expect(pluginUsage([reading]).agents[0]?.windows).toEqual([
      { kind: 'session', model: 'opencode-go/', usedPercent: 100, windowMinutes: 300, resetsAt: null, limited: false },
      { kind: 'weekly', model: 'opencode-go/', usedPercent: 100, windowMinutes: 10_080, resetsAt: null }
    ])
  })
})

function squadOf(found: Pick<Squad, 'id' | 'name' | 'archivedAt'>): Squad {
  return { ...found, description: '', instructions: '', leaderId: '00000000-0000-4000-8000-0000000000aa', members: [], createdAt: 1, updatedAt: 1 }
}
