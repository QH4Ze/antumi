import { beforeEach, describe, expect, it } from 'vitest'
import { createRpcClient, Task, type ListeningPort, type RpcConnection } from '@antumi/protocol'
import { portGroups, portKey, portUrl, openPort, stopPorts, usePorts } from './port-state'
import { showBrowserTab, toggleTerminalPanel } from './core-store'
import { setPortsMaximized, showTerminal, toggleBrowserPanel, togglePortsPanel, useWindow } from './window-store'
import { fakeCore } from './test-two-hosts'
import { TEST_HOST, testCore } from './test-host'

const port: ListeningPort = { sessionId: 'session', pid: 123, startedAt: 'start', port: 3000, address: '127.0.0.1', command: 'node', canStop: true, terminalId: null, conversationId: null, taskId: null, label: null, cwd: '/project' }
beforeEach(() => { testCore.setState(testCore.getInitialState(), true); useWindow.setState(useWindow.getInitialState(), true) })

describe('port presentation', () => {
  it.each([['*','http://127.0.0.1:3000/'], ['0.0.0.0','http://127.0.0.1:3000/'], ['::','http://[::1]:3000/'], ['::1','http://[::1]:3000/'], ['127.0.0.1','http://127.0.0.1:3000/']])('opens %s on a usable local address', (address, url) => {
    expect(portUrl({ ...port, address })).toBe(url)
  })

  it('distinguishes a port reused by a new process and IPv4/IPv6 listeners', () => {
    expect(portKey(port)).not.toBe(portKey({ ...port, startedAt: 'later' }))
    expect(portKey(port)).not.toBe(portKey({ ...port, address: '::1' }))
  })

  it('groups services by task, while keeping unrelated terminals distinct', () => {
    const task = Task.parse({ id: 'task', title: 'Login page', details: '', status: 'running', agent: 'claude', repos: [], dependsOn: [], createdAt: 0, updatedAt: 0 })
    const groups = portGroups([{ ...port, taskId: task.id }, { ...port, taskId: task.id, port: 8080 }, { ...port, sessionId: 'another' }], { task }, {}, [])
    expect(groups.map((each) => [each.title, each.ports.length])).toEqual([['Login page', 2], ['终端', 1]])
  })
})

describe('port panel navigation', () => {
  it('closes inspectors when the port panel opens', () => {
    useWindow.setState({ inspectorOpen: true, conversationInspectorOpen: true })
    togglePortsPanel()
    expect(useWindow.getState()).toMatchObject({ portsPanelOpen: true, inspectorOpen: false, conversationInspectorOpen: false })
    useWindow.setState({ inspectorOpen: true })
    expect(useWindow.getState().portsPanelOpen).toBe(false)
  })

  it('stacks two of the three panels, and a third puts the top one away', async () => {
    testCore.setState({ terminals: [{ id: 'terminal', sessionId: 's', cwd: '/p', title: 'dev', createdAt: 0 }] })
    toggleBrowserPanel()
    togglePortsPanel()
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['browser', 'ports'], browserPanelOpen: true, portsPanelOpen: true })
    await toggleTerminalPanel(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['ports', 'terminal'], browserPanelOpen: false, portsPanelOpen: true, terminalPanelOpen: true })
    showBrowserTab(TEST_HOST, 'tab')
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['terminal', 'browser'], portsPanelOpen: false, browserPanelOpen: true })
    // Already up: it stays where it is.
    showTerminal('terminal')
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['terminal', 'browser'], activeTerminalId: 'terminal' })
    await toggleTerminalPanel(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['browser'], terminalPanelOpen: false })
  })

  it('lets a panel opened beside a maximized one show, back at its size', () => {
    togglePortsPanel()
    setPortsMaximized(true)
    toggleBrowserPanel()
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['ports', 'browser'], portsMaximized: false })
  })

  it('does not leave another utility maximized behind a maximized port panel', () => {
    useWindow.setState({ terminalMaximized: true, browserMaximized: true })
    setPortsMaximized(true)
    expect(useWindow.getState()).toMatchObject({ portsMaximized: true, terminalMaximized: false, browserMaximized: false })
  })

  it('watches browser ownership before opening a conversation tab and focuses its result', async () => {
    const sent: Array<{ id: number; method: string; params: unknown }> = []
    const client = createRpcClient((frame) => sent.push(JSON.parse(frame)))
    const rpc: RpcConnection = { ...client, features: ['ports', 'browser'], close() {}, closed: new Promise(() => {}) }
    testCore.setState({ rpc, connection: 'connected' })
    useWindow.setState({ portsPanelOpen: true, utilityPanelOrder: ['ports'] })
    const operation = openPort(TEST_HOST, { ...port, conversationId: '11111111-1111-4111-8111-111111111111' })
    const watch = sent[0]
    if (!watch) throw new Error('no watch request')
    expect(watch.method).toBe('browser.watchAll')
    client.receive(JSON.stringify({ jsonrpc: '2.0', id: watch.id, result: [] }))
    await Promise.resolve()
    await Promise.resolve()
    const open = sent[1]
    if (!open) throw new Error('no open request')
    expect(open).toMatchObject({ method: 'browser.newTab', params: { conversationId: '11111111-1111-4111-8111-111111111111', url: 'http://127.0.0.1:3000/' } })
    client.receive(JSON.stringify({ jsonrpc: '2.0', id: open.id, result: { id: '55555555-5555-4555-8555-555555555555', conversationId: '11111111-1111-4111-8111-111111111111', url: 'http://127.0.0.1:3000/', title: 'Page', active: true, loading: false, createdAt: 0 } }))
    await operation
    // The page opens under the ports it came from.
    expect(useWindow.getState()).toMatchObject({ browserPanelOpen: true, portsPanelOpen: true, utilityPanelOrder: ['ports', 'browser'] })
    expect(useWindow.getState().error).toBeNull()
  })
})

describe('stopping listening services', () => {
  it('skips protected listeners, stops each process once and refreshes once even after a failure', async () => {
    let calls = 0
    const core = fakeCore({
      'ports.stop': () => ++calls === 1 ? new Error('gone') : { ok: true },
      'ports.list': () => ({ ports: [], problem: null })
    })
    testCore.setState({ rpc: core.rpc, connection: 'connected' })
    const ports = [port, { ...port, port: 8080 }, { ...port, pid: 124, canStop: false }, { ...port, pid: 125 }]
    await Promise.all([stopPorts(TEST_HOST, ports), stopPorts(TEST_HOST, ports)])
    expect(core.methods()).toEqual(['ports.stop', 'ports.stop', 'ports.list'])
    expect(core.params('ports.stop')).toMatchObject([{ pid: 123, startedAt: 'start' }, { pid: 125 }])
    expect(usePorts.of(TEST_HOST).getState().stopping).toBe(false)
  })

  it('does not continue a batch on a replacement connection', async () => {
    const replacement = fakeCore()
    const core = fakeCore({ 'ports.stop': () => {
      testCore.setState({ rpc: replacement.rpc })
      return { ok: true }
    } })
    testCore.setState({ rpc: core.rpc, connection: 'connected' })
    await stopPorts(TEST_HOST, [port, { ...port, pid: 125 }])
    expect(core.methods()).toEqual(['ports.stop'])
    expect(replacement.methods()).toEqual([])
  })
})
