import { useEffect } from 'react'
import { useCore, useHostKey } from './core-store'
import { openOverview, useWindow } from './window-store'
import { setPreference, usePreferences } from './preferences'
import { initialSetupStatus, type SetupProgress } from './setup-progress'
import { useHosts } from './host-scope'
import { coreOf } from './hosts'

export function updateSetup(change: Partial<SetupProgress>): void {
  setPreference('setup', { ...usePreferences.getState().setup, ...change })
}

export function openSetup(): void {
  openOverview()
  setPreference('firstThingsHidden', false)
  const previous = usePreferences.getState().setup
  updateSetup({ status: 'active', ...(previous.status === 'complete' ? { sessionChoice: 'pending', confirmed: null } : {}) })
}

const any = (records: object): boolean => { for (const _ in records) return true; return false }
const hasWork = ({ tasks, conversations }: { tasks: object; conversations: object }): boolean => any(tasks) || any(conversations)

// The first-run page has the window to itself, before the interface: from the very first frame of a
// new user's first launch (one with work on a host is not new, whatever this profile remembers), and
// again when asked for. Settings and the guide, opened from it, are read in the interface; closing
// them comes back to it.
export function useWelcoming(): boolean {
  const { status } = usePreferences((state) => state.setup)
  const seen = usePreferences((state) => state.guideSeen)
  const elsewhere = useWindow((state) => state.settingsOpen || state.guideOpen)
  const worked = useHosts(hasWork).some(({ value }) => value)
  return (status === 'active' || (status === 'new' && !seen && !worked)) && !elsewhere
}

// A page asked for by name, as a notification, a link or a shortcut does.
const onNamedPage = (state: ReturnType<typeof useWindow.getState>): boolean =>
  state.section !== 'tasks' || state.selectedId !== null || state.inboxOpen || state.worktreesOpen || state.routinesOpen || state.marketOpen

export function useFirstRunSetup(): void {
  const host = useHostKey()
  const active = usePreferences((state) => state.setup).status === 'active'
  const called = useWindow(onNamedPage)
  // Never between the user and what they went to; it can be opened again from the help menu.
  useEffect(() => { if (active && called) updateSetup({ status: 'paused' }) }, [active, called])
  const connected = useCore((state) => state.connection === 'connected')
  const environment = useCore((state) => state.environment)
  useEffect(() => {
    const { setup, guideSeen } = usePreferences.getState()
    if (!connected || !environment || setup.status !== 'new') return
    updateSetup({ status: initialSetupStatus(guideSeen, hasWork(coreOf(host).getState())) })
    setPreference('guideSeen', true)
  }, [connected, environment, host])
}
