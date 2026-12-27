import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createRpcClient, deviceToolName, DEVICE_TOOL_KINDS, type RpcConnection } from '@antumi/protocol'
import { antumiReadTools } from './agent-command'
import { deviceToolsOverCore } from './mcp-device-tools'
import { checkPreviewFile, createMcpHandler } from './mcp-server'

const conversationId = '00000001-0000-4000-8000-000000000000'
const device = { id: 'android:Pixel', platform: 'android', name: 'Pixel', osVersion: '15', state: 'booted', startedHere: true, conversationId: null }
const Frame = z.object({ id: z.number(), method: z.string(), params: z.record(z.string(), z.unknown()) })

function fakeCore(answer: (frame: z.infer<typeof Frame>) => Promise<{ result: unknown } | { error: unknown }>) {
  const calls: z.infer<typeof Frame>[] = []
  const client = createRpcClient((text) => {
    const frame = Frame.parse(JSON.parse(text))
    calls.push(frame)
    void answer(frame).then((reply) => client.receive(JSON.stringify({ jsonrpc: '2.0', id: frame.id, ...reply })))
  })
  const rpc: RpcConnection = { ...client, features: ['devices'], close: () => {}, closed: new Promise(() => {}) }
  return { calls, withCore: async <T>(work: (connection: RpcConnection) => Promise<T>) => work(rpc) }
}

const done = async () => ({ result: { device, text: '好了' } })

function tools(core: ReturnType<typeof fakeCore>, openWaitMs?: number) {
  const entries = deviceToolsOverCore(core.withCore, conversationId, openWaitMs === undefined ? {} : { openWaitMs })
  return (name: string, args: Record<string, unknown> = {}) => entries.find((entry) => entry.spec.name === `device_${name}`)!.run(args)
}

describe('device tools', () => {
  it('act on the emulator last opened, and turn their arguments into core actions', async () => {
    const core = fakeCore(done)
    const call = tools(core)
    expect(await call('tap', { ref: 'e1' })).toMatchObject({ isError: true })
    expect(core.calls).toEqual([])
    await call('open', { id: device.id })
    await call('tap', { x: 3, y: 4 })
    await call('app', { action: 'install', value: '/tmp/app.apk' })
    expect(core.calls.map((frame) => frame.params)).toEqual([
      { conversationId, id: device.id, action: { type: 'open' } },
      { conversationId, id: device.id, action: { type: 'tap', x: 3, y: 4 } },
      { conversationId, id: device.id, action: { type: 'install', path: '/tmp/app.apk' } }
    ])
  })

  it('answer before the agent gives up on a slow start, and pick it up on the next call', async () => {
    let finish = () => {}
    const started = new Promise<void>((resolve) => { finish = resolve })
    const core = fakeCore(async () => { await started; return done() })
    const call = tools(core, 5)
    expect((await call('open', { id: device.id })).content).toEqual([{ type: 'text', text: expect.stringContaining('还在启动') }])
    finish()
    expect((await call('open', { id: device.id })).content).toEqual([{ type: 'text', text: '好了' }])
    expect(core.calls).toHaveLength(1)
  })

  it('give a refusal back as text the model can act on', async () => {
    const core = fakeCore(async () => ({ error: { code: -32000, message: '另一个对话正在用这台模拟器', data: { reason: 'device-in-use' } } }))
    expect(await tools(core)('snapshot', { id: device.id })).toEqual({ isError: true, content: [{ type: 'text', text: '另一个对话正在用这台模拟器' }] })
  })

  it('serve only the reading ones to a read-only conversation, and ask nothing for those', async () => {
    const core = fakeCore(done)
    const handle = createMcpHandler({ preview: checkPreviewFile, devices: deviceToolsOverCore(core.withCore, conversationId), planOnly: true })
    const listed = await handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
    const names = z.object({ tools: z.array(z.object({ name: z.string() })) }).parse(listed?.result).tools.map((tool) => tool.name)
    const reading = ['list', 'snapshot', 'screenshot', 'logs'].map((kind) => `device_${kind}`)
    expect(names.filter((name) => name.startsWith('device_'))).toEqual(reading)
    expect(DEVICE_TOOL_KINDS.map(deviceToolName).filter((name) => antumiReadTools(true).includes(name))).toEqual(reading)
  })
})
