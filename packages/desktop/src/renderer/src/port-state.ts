import { t } from './i18n'
import { useEffect } from 'react'
import type { Conversation, ListeningPort, PortList, RpcConnection, Task, Terminal } from '@antumi/protocol'
import { followedBrowserScope } from './browser-state'
import { perform, showBrowserTab, useCore, useHostKey } from './core-store'
import { showBrowserPanel, useWindow } from './window-store'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'
import { createPerHostStore } from './per-host-store'

export const usePorts = createPerHostStore<{ list: PortList; loading: boolean; stopping: boolean }>(() => ({ list: { ports: [], problem: null }, loading: true, stopping: false }))

// Poll only while the panel is visible, without overlapping OS scans or applying a disconnected reply.
export function usePortPolling(): void {
  const host = useHostKey()
  const rpc = useCore((s) => s.rpc)
  const open = useWindow((s) => s.portsPanelOpen)
  useEffect(() => {
    if (!rpc) {
      usePorts.of(host).setState({ list: { ports: [], problem: null }, loading: true })
      return
    }
    if (!open || !rpc.features.includes('ports')) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const list = await rpc.call('ports.list', {})
        if (live) usePorts.of(host).setState({ list, loading: false })
      } catch (error) {
        if (live) usePorts.of(host).setState({ list: { ports: [], problem: error instanceof Error ? error.message : String(error) }, loading: false })
      }
      if (live) timer = setTimeout(() => { void poll() }, 2000)
    }
    usePorts.of(host).setState({ loading: true })
    void poll()
    return () => { live = false; clearTimeout(timer) }
  }, [rpc, open, host])
}

export function portKey(port: Pick<ListeningPort, 'sessionId' | 'pid' | 'startedAt' | 'port' | 'address'>): string {
  return JSON.stringify([port.sessionId, port.pid, port.startedAt, port.port, port.address])
}

export function portUrl(port: Pick<ListeningPort, 'address' | 'port'>): string {
  const address = port.address === '::' ? '::1' : ['*', '0.0.0.0'].includes(port.address) ? '127.0.0.1' : port.address
  const host = address.includes(':') ? `[${address}]` : address
  return `http://${host}:${port.port}/`
}

export function portGroups(ports: readonly ListeningPort[], tasks: Record<string, Task>, conversations: Record<string, Conversation>, terminals: readonly Terminal[]): Array<{ id: string; title: string; conversation: Conversation | undefined; ports: ListeningPort[] }> {
  const groups = new Map<string, { id: string; title: string; conversation: Conversation | undefined; ports: ListeningPort[] }>()
  for (const port of ports) {
    const task = port.taskId ? tasks[port.taskId] : undefined
    const conversation = port.conversationId ? conversations[port.conversationId] : undefined
    const terminal = terminals.find((each) => each.id === port.terminalId)
    const id = port.taskId ?? port.conversationId ?? port.terminalId ?? port.sessionId
    const group = groups.get(id) ?? { id, title: task?.title ?? conversation?.title ?? terminal?.title ?? t('SettingsPage.terminal'), conversation, ports: [] }
    group.ports.push(port)
    groups.set(id, group)
  }
  return [...groups.values()]
}

export async function openPort(host: HostKey, port: ListeningPort): Promise<void> {
  const scope = followedBrowserScope(host)
  showBrowserPanel(null)
  const tab = await perform(host, async (rpc) => {
    const url = portUrl(port)
    const tabs = await rpc.call('browser.watchAll', {})
    const existing = tabs.find((each) => each.url === url && each.conversationId === port.conversationId)
    return existing
      ? rpc.call('browser.userNavigate', { tabId: existing.id, to: { history: 'reload' } })
      : rpc.call('browser.newTab', { ...(port.conversationId ? { conversationId: port.conversationId } : {}), url })
  })
  if (tab) showBrowserTab(host, tab.id, scope)
}

// Stopping a process closes all of its listeners, including dual-stack bindings.
export function stopTargets(ports: readonly ListeningPort[]): ListeningPort[] {
  const processes = new Map<string, ListeningPort>()
  for (const port of ports) {
    if (port.canStop) processes.set(JSON.stringify([port.pid, port.startedAt]), port)
  }
  return [...processes.values()]
}

export async function stopPorts(host: HostKey, ports: readonly ListeningPort[]): Promise<void> {
  const store = usePorts.of(host)
  const rpc = coreOf(host).getState().rpc
  const targets = stopTargets(ports)
  if (!rpc || store.getState().stopping || !targets.length) return
  store.setState({ stopping: true })
  try {
    for (const { sessionId, pid, startedAt, port, address } of targets) {
      if (coreOf(host).getState().rpc !== rpc) return
      await perform(host, (client) => client.call('ports.stop', { sessionId, pid, startedAt, port, address }))
    }
    if (coreOf(host).getState().rpc === rpc) await refreshPorts(host, rpc)
  } finally {
    store.setState({ stopping: false })
  }
}

async function refreshPorts(host: HostKey, rpc: RpcConnection | null): Promise<void> {
  if (!rpc) return
  const list = await rpc.call('ports.list', {}).catch(() => null)
  if (list && coreOf(host).getState().rpc === rpc) usePorts.of(host).setState({ list, loading: false })
}
