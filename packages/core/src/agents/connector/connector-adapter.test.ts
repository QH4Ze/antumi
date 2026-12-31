import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { ADAPTER_PROTOCOL, AUTO_BACKEND } from '@antumi/protocol'
import { connector } from './connector-adapter'
import { adaptersDir } from './manifest-loader'

const manifest = (id: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  protocol: ADAPTER_PROTOCOL,
  id,
  label: `Label ${id}`,
  command: { argv: [id, 'acp'] },
  detect: { commands: [process.execPath] },
  ...extra
})

describe('the connector adapter', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'antumi-connector-adapter-'))
    vi.stubEnv('ANTUMI_HOME', root)
    connector.chooseBackend?.(AUTO_BACKEND)
  })
  afterEach(async () => {
    connector.chooseBackend?.(AUTO_BACKEND)
    await rm(adaptersDir(), { recursive: true, force: true })
    await connector.detect!('', process.platform)
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  const install = async (folder: string, id: string, extra?: Record<string, unknown>) => {
    await mkdir(path.join(adaptersDir(), folder), { recursive: true })
    await writeFile(path.join(adaptersDir(), folder, 'manifest.json'), manifest(id, extra))
  }

  it('takes the first manifest installed under auto, and the chosen one while it is still there', async () => {
    await install('beta', 'beta')
    await install('alpha', 'alpha')
    expect(await connector.resolveBackend?.()).toBe('alpha')
    connector.chooseBackend?.('beta')
    expect(await connector.resolveBackend?.()).toBe('beta')
    connector.chooseBackend?.(AUTO_BACKEND)
    expect(await connector.resolveBackend?.()).toBe('alpha')
    connector.chooseBackend?.('gone')
    expect(await connector.resolveBackend?.()).toBe('alpha')
  })

  it('offers each one the modes it maps, whichever new conversations run on', async () => {
    await install('alpha', 'alpha', { modeValues: { auto: 'auto', readOnly: 'plan' } })
    await install('beta', 'beta')
    await connector.detect!('', process.platform)
    for (const choice of ['alpha', 'beta']) {
      connector.chooseBackend?.(choice)
      expect(connector.permissionModesFor?.('alpha')).toEqual(['ask', 'auto', 'readOnly'])
      expect(connector.permissionModesFor?.('beta')).toEqual(['ask'])
      expect(connector.permissionModesFor?.('gone')).toEqual(['ask'])
      expect(await connector.detect!('', process.platform)).toMatchObject({ status: 'ok', path: process.execPath, runtime: { active: choice, available: ['alpha', 'beta'] } })
    }
  })

  it('is not ready while the one chosen is missing, and under auto takes one that is there', async () => {
    const none = { detect: { commands: ['no-such-agent-command-here'] } }
    await install('absent', 'absent', none)
    expect(await connector.detect!('', process.platform)).toMatchObject({ status: 'missing', runtime: { active: 'absent', available: [] } })
    await install('found', 'found')
    expect(await connector.detect!('', process.platform)).toMatchObject({ status: 'ok', runtime: { active: 'found', available: ['found'] } })
    expect(await connector.resolveBackend?.()).toBe('found')
    connector.chooseBackend?.('absent')
    expect(await connector.detect!('', process.platform)).toMatchObject({ status: 'unknown', problem: 'probe-failed', path: null, runtime: { active: 'absent' } })
  })

  it('looks for the command it starts where the manifest names nothing else, its own file included', async () => {
    await install('local', 'local', { detect: undefined, command: { argv: ['./agent-bin'] } })
    const file = path.join(adaptersDir(), 'local', 'agent-bin')
    expect(await connector.detect!('', process.platform)).toMatchObject({ status: 'missing' })
    await writeFile(file, '#!/bin/sh\n')
    if (process.platform !== 'win32') await chmod(file, 0o755)
    expect(await connector.detect!('', process.platform)).toMatchObject({ status: 'ok', path: file })
  })

  it('starts the manifest its backend names, and refuses one that is gone at launch', async () => {
    await install('alpha', 'alpha', { command: { argv: ['node', './bridge.mjs'] } })
    expect(connector.command({ providerSessionId: null, resume: false, handoffPath: null, extraProjects: [], backend: 'alpha' })).toEqual({
      command: 'node',
      args: [path.resolve(adaptersDir(), 'alpha', 'bridge.mjs')],
      env: {},
      unsetEnv: []
    })
    expect(() => connector.command({ providerSessionId: null, resume: false, handoffPath: null, extraProjects: [], backend: 'gone' })).not.toThrow()
    const stage = { sessionsRoot: root, conversationId: 'c', stageId: 's', planOnly: false }
    await expect(connector.launch!.prepare(stage, undefined, { providerSessionId: null, resume: false, handoffPath: null, extraProjects: [], backend: 'gone' })).rejects.toThrow(/gone/)
  })

  it('starts with the agent\'s own mode when the manifest maps none, and switches to a mapped one', async () => {
    const Frame = z.looseObject({ id: z.union([z.string(), z.number()]).optional(), method: z.string().optional(), params: z.unknown().optional() })
    const open = (driver: ReturnType<typeof connector.createDriver>, session: Record<string, unknown>) => {
      const sent: unknown[] = []
      const flush = () => {
        for (const frame of driver.due()) {
          sent.push(frame)
          driver.apply({ dir: 'out', at: 1, frame })
        }
      }
      flush()
      driver.apply({ dir: 'in', at: 2, frame: { id: 'connector-init', result: { protocolVersion: 1, authMethods: [] } } })
      flush()
      driver.apply({ dir: 'in', at: 3, frame: { id: 'connector-session', result: { sessionId: 'session', ...session } } })
      flush()
      return sent.map((frame) => Frame.parse(frame))
    }

    await install('alpha', 'alpha')
    const plain = connector.createDriver('stage', { cwd: '/work', extraDirs: [], resume: null, preferred: { permissionMode: 'ask' }, backend: 'alpha' })
    expect(open(plain, {}).map((frame) => frame.method)).toEqual(['initialize', 'session/new'])
    expect(plain.ready()).toBe(true)
    expect(plain.failure()).toBeNull()

    await install('beta', 'beta', { modeValues: { ask: 'ask', auto: 'auto' } })
    const mapped = connector.createDriver('stage', { cwd: '/work', extraDirs: [], resume: null, preferred: { permissionMode: 'ask' }, backend: 'beta' })
    const modes = { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask' }, { id: 'auto', name: 'Auto' }] }
    expect(open(mapped, { modes }).map((frame) => frame.method)).toEqual(['initialize', 'session/new'])
    expect(mapped.ready()).toBe(true)
    const [switchFrame] = mapped.setOption('permissionMode', 'auto')
    const request = z.looseObject({ id: z.union([z.string(), z.number()]), method: z.string(), params: z.unknown() }).parse(switchFrame)
    expect(request).toMatchObject({ method: 'session/set_mode', params: { sessionId: 'session', modeId: 'auto' } })
    mapped.apply({ dir: 'out', at: 4, frame: switchFrame })
    mapped.apply({ dir: 'in', at: 5, frame: { id: request.id, result: {} } })
    expect(mapped.items.list().filter((item) => item.kind === 'state').at(-1)).toMatchObject({ permissionMode: 'auto' })
  })

  it('reads the models an agent reports, and returns nothing for one that reports none', async () => {
    const stub = (session: Record<string, unknown>) => [
      "const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\\n')",
      "let buffer = ''",
      "process.stdin.on('data', (chunk) => {",
      "  buffer += chunk.toString('utf8')",
      "  let at",
      "  while ((at = buffer.indexOf('\\n')) >= 0) {",
      "    const line = buffer.slice(0, at)",
      "    buffer = buffer.slice(at + 1)",
      "    if (!line.trim()) continue",
      "    let frame",
      "    try { frame = JSON.parse(line) } catch { continue }",
      "    if (frame.id === undefined) continue",
      "    if (frame.method === 'initialize') send({ jsonrpc: '2.0', id: frame.id, result: { protocolVersion: 1, authMethods: [] } })",
      "    else if (frame.method === 'session/new') send({ jsonrpc: '2.0', id: frame.id, result: " + JSON.stringify(session) + " })",
      "    else send({ jsonrpc: '2.0', id: frame.id, result: {} })",
      "  }",
      "})",
      "process.stdin.on('end', () => process.exit(0))"
    ].join('\n')
    const installStub = async (id: string, session: Record<string, unknown>) => {
      await mkdir(path.join(adaptersDir(), id), { recursive: true })
      await writeFile(path.join(adaptersDir(), id, 'stub.mjs'), stub(session))
      await writeFile(path.join(adaptersDir(), id, 'manifest.json'), manifest(id, { command: { argv: [process.execPath, './stub.mjs'] } }))
    }

    await installStub('plain', { sessionId: 's1' })
    connector.chooseBackend?.('plain')
    expect(await connector.catalog?.(root)).toBeNull()

    const configOptions = [{ id: 'model', name: 'Model', category: 'model', currentValue: 'one', options: [{ value: 'one', name: 'One' }, { value: 'two', name: 'Two' }] }]
    await installStub('models', { sessionId: 's2', configOptions })
    connector.chooseBackend?.('models')
    const catalog = await connector.catalog?.(root)
    expect(catalog?.models.map((model) => model.id).sort()).toEqual(['one', 'two'])
  })
})
