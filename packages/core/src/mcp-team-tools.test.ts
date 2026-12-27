import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createRpcClient, type RpcConnection } from '@antumi/protocol'
import { teamToolsOverCore } from './mcp-team-tools'

describe('team tools', () => {
  it('follows up on a called team only where core takes it, bound to its own conversation', async () => {
    const parent = '11111111-1111-4111-8111-111111111111'
    const call = '22222222-2222-4222-8222-222222222222'
    const sent: unknown[] = []
    const client = createRpcClient((text) => {
      const frame = z.object({ id: z.number(), method: z.string(), params: z.unknown() }).parse(JSON.parse(text))
      sent.push({ method: frame.method, params: frame.params })
      queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { code: -32000, message: '团队任务已取消', data: { reason: 'squad-call-message-cancelled' } } })))
    })
    const rpc: RpcConnection = { ...client, features: ['squad-calls', 'team-call-message'], close: () => {}, closed: new Promise(() => {}) }
    const named = (features: string[]) => teamToolsOverCore(async (action) => action(rpc), parent, features).find((tool) => tool.spec.name === 'antumi_team_message')
    expect(named(['squad-calls'])).toBeUndefined()
    const result = await named(['squad-calls', 'team-call-message'])!.run({ id: call, callId: call, text: ' Add tests ' })
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('团队任务已取消') }] })
    expect(sent).toEqual([{ method: 'squadCalls.message', params: { id: parent, callId: call, text: 'Add tests' } }])
  })
  it('binds every operation to its own conversation and cannot accept broader permissions or arbitrary projects', async () => {
    const parent = '11111111-1111-4111-8111-111111111111'
    const squad = '22222222-2222-4222-8222-222222222222'
    const sent: { method: string; params: unknown }[] = []
    const client = createRpcClient((text) => {
      const frame = z.object({ id: z.number(), method: z.string(), params: z.unknown() }).parse(JSON.parse(text))
      sent.push(frame)
      queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: frame.id,
        ...frame.method === 'squadCalls.targets' || frame.method === 'squadCalls.list' ? { result: [] } : { error: { code: -32000, message: 'Refused', data: { reason: 'squad-call-forbidden' } } }
      })))
    })
    const rpc: RpcConnection = { ...client, features: ['squad-calls'], close: () => {}, closed: new Promise(() => {}) }
    const tools = teamToolsOverCore(async (action) => action(rpc), parent)
    const run = (name: string, input: Record<string, unknown>) => tools.find((tool) => tool.spec.name === name)!.run(input)
    expect((await run('antumi_team_list', {})).isError).toBe(false)
    expect((await run('antumi_team_dispatch', { id: squad, squadId: squad, instruction: 'Do the work', ref: 'once', permissionMode: 'bypass', projectPaths: ['/private'] })).isError).toBe(true)
    expect(sent.at(-1)).toEqual({ id: expect.any(Number), method: 'squadCalls.dispatch', params: { id: parent, squadId: squad, instruction: 'Do the work', ref: 'once' } })
    await run('antumi_team_status', {})
    expect(sent.at(-1)).toMatchObject({ method: 'squadCalls.list', params: { id: parent, read: true } })
    await run('antumi_team_cancel', { id: squad, callId: squad })
    expect(sent.at(-1)).toMatchObject({ method: 'squadCalls.cancel', params: { id: parent, callId: squad } })
  })

  it('exposes and forwards projects only when core advertises squad-call-projects, and refuses explicit projects on older cores', async () => {
    const parent = '11111111-1111-4111-8111-111111111111'
    const squad = '22222222-2222-4222-8222-222222222222'
    const call = {
      id: '33333333-3333-4333-8333-333333333333',
      parentId: parent,
      taskId: 't1',
      ref: 'r1',
      squad: {
        id: squad,
        name: 'Delivery',
        leaderId: '44444444-4444-4444-8444-444444444444',
        members: [
          { id: '44444444-4444-4444-8444-444444444444', name: 'Leader', agent: 'claude', capability: 'readOnly' },
          { id: '55555555-5555-4555-8555-555555555555', name: 'Developer', agent: 'claude', capability: 'develop' }
        ],
        archivedAt: null,
        createdAt: 1,
        updatedAt: 1
      },
      instruction: 'Deploy',
      images: [],
      sources: [{ path: '/work/service', base: 'abc', reference: false }],
      permissionMode: 'acceptEdits',
      allowBypass: false,
      runId: null,
      state: 'queued',
      result: null,
      error: null,
      version: 0,
      deliveredVersion: 0,
      outcomes: [],
      createdAt: 1,
      updatedAt: 1
    }
    const sent: { method: string; params: unknown }[] = []
    let liveFeatures: string[] = ['squad-calls', 'squad-call-projects', 'caller-permission-mode']
    const client = createRpcClient((text) => {
      const frame = z.object({ id: z.number(), method: z.string(), params: z.unknown() }).parse(JSON.parse(text))
      sent.push(frame)
      queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: call })))
    })
    const rpc: RpcConnection = { ...client, get features() { return liveFeatures }, close: () => {}, closed: new Promise(() => {}) }
    const dispatchOf = (features: string[]) => teamToolsOverCore(async (action) => action(rpc), parent, features).find((tool) => tool.spec.name === 'antumi_team_dispatch')!

    // Check all four combinations of caller-permission-mode and squad-call-projects.
    const base = dispatchOf(['squad-calls'])
    const modeOnly = dispatchOf(['squad-calls', 'caller-permission-mode'])
    const projectsOnly = dispatchOf(['squad-calls', 'squad-call-projects'])
    const both = dispatchOf(['squad-calls', 'squad-call-projects', 'caller-permission-mode'])
    expect(JSON.stringify(base.spec.inputSchema)).not.toMatch(/"(projects|permissionMode)"/)
    expect(JSON.stringify(modeOnly.spec.inputSchema)).toContain('"permissionMode"')
    expect(JSON.stringify(modeOnly.spec.inputSchema)).not.toContain('"projects"')
    expect(JSON.stringify(projectsOnly.spec.inputSchema)).toContain('"projects"')
    expect(JSON.stringify(projectsOnly.spec.inputSchema)).not.toContain('"permissionMode"')
    expect(JSON.stringify(both.spec.inputSchema)).toContain('"projects"')
    expect(JSON.stringify(both.spec.inputSchema)).toContain('"permissionMode"')
    expect(base.spec.description).not.toContain('projects')
    expect(both.spec.description).toContain('首项为任务主项目')

    // Older core at tool init: explicit projects must be rejected without sending a dispatch RPC.
    liveFeatures = ['squad-calls']
    expect((await base.run({ squadId: squad, instruction: 'Deploy', ref: 'r0', projects: ['/work/service'] })).isError).toBe(true)
    expect(sent).toEqual([])
    expect((await base.run({ squadId: squad, instruction: 'Deploy', ref: 'r0' })).isError).toBe(false)
    expect(sent.at(-1)).toEqual({
      id: expect.any(Number),
      method: 'squadCalls.dispatch',
      params: { id: parent, squadId: squad, instruction: 'Deploy', ref: 'r0' }
    })

    // Runtime downgrade: initialized with squad-call-projects, but the live RPC connection lacks it.
    const beforeDowngrade = sent.length
    expect((await both.run({ squadId: squad, instruction: 'Deploy', ref: 'r-down', projects: ['/work/service'] })).isError).toBe(true)
    expect(sent).toHaveLength(beforeDowngrade)

    // Full support on both init and live connection.
    liveFeatures = ['squad-calls', 'squad-call-projects', 'caller-permission-mode']
    expect((await both.run({ squadId: squad, instruction: 'Deploy', ref: 'r1', projects: ['/work/service'], permissionMode: 'acceptEdits' })).isError).toBe(false)
    expect(sent.at(-1)).toEqual({
      id: expect.any(Number),
      method: 'squadCalls.dispatch',
      params: { id: parent, squadId: squad, instruction: 'Deploy', ref: 'r1', projects: ['/work/service'], permissionMode: 'acceptEdits' }
    })
    expect((await both.run({ squadId: squad, instruction: 'Deploy', ref: 'r2', projects: [] })).isError).toBe(true)
  })
})
