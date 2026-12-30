import { container, elements, handler } from './test-dom'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { ListeningPort } from '@antumi/protocol'
import { PortsPanel } from './components/PortsPanel'
import { usePorts } from './port-state'
import { inTestHost, TEST_HOST, testCore } from './test-host'
import { fakeCore } from './test-two-hosts'
import { useWindow } from './window-store'

let pick: (value: string) => void
vi.mock('./components/ChatPicker', () => ({
  ChatPicker: ({ onChange }: { onChange: typeof pick }) => { pick = onChange; return null }
}))
vi.mock('./components/Popover', () => ({ Popover: ({ children }: { children: ReactNode }) => children }))

it('invalidates an open confirmation when listeners change and stops only eligible services in scope', async () => {
  const port: ListeningPort = { sessionId: 'session', pid: 123, startedAt: 'start', port: 3000, address: '127.0.0.1', command: 'node', canStop: true, terminalId: null, conversationId: null, taskId: 'a', label: null, cwd: '/project' }
  const ports = [port, { ...port, pid: 124, taskId: 'b' }, { ...port, pid: 125, canStop: false }]
  const core = fakeCore({ 'ports.stop': () => ({ ok: true }), 'ports.list': () => ({ ports: [], problem: null }) })
  testCore.setState({ rpc: core.rpc, connection: 'connected' })
  useWindow.setState({ section: 'tasks', selectedId: 'a' })
  const store = usePorts.of(TEST_HOST)
  store.setState({ list: { ports, problem: null }, loading: false })
  const { node, element } = container()
  const root = createRoot(element)
  const buttons = () => elements(node, el => el.tagName === 'BUTTON' && el.textContent.includes('全部停止'))
  const press = (index: number) => act(async () => { handler(buttons()[index]!, 'onClick')({}) })
  try {
    await act(async () => { root.render(inTestHost(createElement(PortsPanel))) })
    await act(async () => pick('current'))
    await press(0)
    expect(buttons()).toHaveLength(2)
    act(() => store.setState({ list: { ports: [...ports, { ...port, pid: 126, port: 4000 }], problem: null } }))
    expect(buttons()).toHaveLength(1)
    expect(core.methods()).toEqual([])
    await press(0)
    await press(1)
    expect(core.params('ports.stop')).toMatchObject([{ pid: 123 }, { pid: 126 }])
  } finally {
    act(() => root.unmount())
    store.setState(store.getInitialState(), true)
    testCore.setState(testCore.getInitialState(), true)
    useWindow.setState(useWindow.getInitialState(), true)
  }
})
