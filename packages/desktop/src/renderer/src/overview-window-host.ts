import type { HostKey } from '../../shared/backend-location'
import type { OverviewExit, OverviewWindowEvent } from '../../shared/overview-window'
import { addUnseen, dropUnseen } from './core-store'
import { canOpenOverviewWindow, onOverviewEvent, tellOverviewUnseen, watchOverviewWindow } from './desktop-bridge'
import { coreOf, followCores, hostKeys, hostOf } from './hosts'
import { goTo } from './overview-leave'
import { closeOverviewChat, useWindow } from './window-store'

// What an exit is about, where it names something a host has to have listed first.
function subject(exit: OverviewExit): string | null {
  switch (exit.to) {
    case 'item': return exit.item.target.id
    case 'chat': case 'task': case 'discussion': case 'squad': return exit.id
    case 'todos': case 'handOver': return exit.conversationId
    default: return null
  }
}

const listed = (host: HostKey | null) => coreOf(host).getState().attentionSummaryMode !== null

// A main window made for this has yet to hear from its hosts, a conversation perhaps before the task
// it is of. Once every one has answered, what none lists is gone, and there is no more to wait for.
function reached(exit: OverviewExit): boolean {
  const id = subject(exit)
  if (id !== null && hostOf(id)) return listed(hostOf(id))
  if (id === null && 'host' in exit && hostKeys().includes(exit.host)) return listed(exit.host) && (exit.to !== 'agent' || coreOf(exit.host).getState().agentProfiles[exit.id] !== undefined)
  return hostKeys().length > 0 && hostKeys().every(listed)
}

// The main window's half: it goes where the overview's window leads, keeps what is unread for both,
// and counts what is open there as looked at.
export function startOverviewWindowHost(): () => void {
  if (!canOpenOverviewWindow()) return () => {}
  let waiting: OverviewExit | null = null
  let unread: string[] = []
  const settle = () => {
    if (unread.length > 0) {
      const known = unread.filter((id) => hostOf(id))
      if (known.length > 0) {
        unread = unread.filter((id) => !known.includes(id))
        addUnseen(known)
      }
    }
    if (!waiting || !reached(waiting)) return
    const exit = waiting
    waiting = null
    goTo(exit)
  }
  const hear = (event: OverviewWindowEvent) => {
    if (event.type === 'viewing') useWindow.setState({ overviewWindowChat: event.id })
    else if (event.type === 'read') dropUnseen(event.ids)
    else if (event.type === 'unread') unread = [...new Set([...unread, ...event.ids])]
    // The last place asked for is the one the user is waiting to see.
    else waiting = event.exit
    settle()
  }
  let told: string | null = null
  const tell = () => {
    const unseen = hostKeys().flatMap((host) => Object.keys(coreOf(host).getState().unseen))
    const key = unseen.join('\n')
    if (key === told) return
    told = key
    tellOverviewUnseen(unseen)
  }
  tell()
  const offEvents = onOverviewEvent(hear)
  const offWindow = watchOverviewWindow((open) => {
    // Its dialog goes to that window with the rest, and does not come back up with the page.
    if (open) closeOverviewChat()
    useWindow.setState({ overviewAway: open })
  })
  const offCores = followCores((_host, next, previous) => {
    if (next.unseen !== previous.unseen) tell()
    settle()
  }, () => { tell(); settle() })
  return () => { offEvents(); offWindow(); offCores() }
}
