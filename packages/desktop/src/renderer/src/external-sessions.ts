import { useEffect } from 'react'
import type { AgentKind, ExternalSession } from '@antumi/protocol'
import { useCore, useHostKey } from './core-store'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'
import { createPerHostStore } from './per-host-store'

type ExternalSessionsState = { sessions: ExternalSession[] | null; sources?: AgentKind[]; loading: boolean }
// What the first visit offers to bring over; null until the first scan answers.
export const useExternalSessions = createPerHostStore<ExternalSessionsState>(() => ({ sessions: null, loading: false }))

// Quietly: a first visit is no place for an error about a folder the user never opened here.
export async function loadExternalSessions(host: HostKey): Promise<void> {
  const { rpc } = coreOf(host).getState()
  if (!rpc || useExternalSessions.of(host).getState().loading) return
  if (!rpc.features.includes('session-import')) {
    useExternalSessions.of(host).setState({ sessions: [] })
    return
  }
  useExternalSessions.of(host).setState({ loading: true })
  try {
    const { sessions, sources } = await rpc.call('sessionImports.list', { discoverOnly: true })
    useExternalSessions.of(host).setState({ sessions, sources, loading: false })
  } catch {
    useExternalSessions.of(host).setState((state) => ({ sessions: state.sessions ?? [], loading: false }))
  }
}

export function useExternalSessionsWhen(wanted: boolean): ExternalSession[] | null {
  const host = useHostKey()
  const connected = useCore((state) => state.connection === 'connected')
  const sessions = useExternalSessions((state) => state.sessions)
  useEffect(() => { if (wanted && connected && sessions === null) void loadExternalSessions(host) }, [wanted, connected, sessions, host])
  return sessions
}
