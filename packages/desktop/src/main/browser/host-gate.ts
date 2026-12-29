import { randomUUID } from 'node:crypto'
import type { CallbackResponse, WebRequestFilter } from 'electron'
import { BROWSER_HOST_DECISION_WAIT_MS, isAllowedNavigationUrl, isLocalHost, type BrowserNavigationOutcome } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { isPageAddress, NearNames, refusedFromElsewhere, type NameResolver } from './own-network'
import type { Tab } from './tabs'

export type HostCheck = { checkId: string; tabId: string; conversationId: string | null; host: string; url: string }
// A popup's page belongs to its tab at the gate, but no tab reports what was blocked in it.
type GatedTab = Pick<Tab, 'id' | 'conversationId' | 'host'> & { popup?: boolean }
export type GateOutcome = BrowserNavigationOutcome | 'refused'

// What a session's tabs may reach of this computer. `elsewhere`: another machine's, which go out through
// that machine and open nothing but pages. `plugin-elsewhere`: a plugin's on another machine, which go
// out from here and are kept from this computer's own addresses too.
export type TabReach = 'here' | 'elsewhere' | 'plugin-elsewhere'

type GatedRequest = { url: string; resourceType: string; webContentsId?: number }
export type GatedSession = NameResolver & {
  webRequest: { onBeforeRequest(filter: WebRequestFilter, listener: (details: GatedRequest, callback: (response: CallbackResponse) => void) => void): void }
}

// Whether a request is a page-level navigation the gate has a say in: a top frame going to a
// web host outside local development. Everything a page loads for itself passes.
export function gatedHost(request: Pick<GatedRequest, 'url' | 'resourceType'>): string | null {
  if (request.resourceType !== 'mainFrame') return null
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return isLocalHost(url.hostname) ? null : url.hostname
}

function refused(reach: TabReach, url: string): boolean {
  if (reach === 'here') return false
  return !isPageAddress(url) || (reach === 'plugin-elsewhere' && /^https?:/i.test(url) && refusedFromElsewhere(url))
}

// Holds every top-level navigation to a site outside local development until core says whether
// the user allows it. The core asked is the one of the tab's own machine. One place for all of them:
// the agent's goto, a link the user clicks in the live view, a redirect. Core keeps the policy; the gate only asks.
// It holds them in the network stack rather than through the tab's debugger: a page whose requests
// pass through DevTools interception is one Cloudflare's challenge never clears, however often
// the user ticks its box.
export class HostGate {
  private readonly pending = new Map<string, { host: HostKey; resolve: (allow: boolean) => void; timer: NodeJS.Timeout }>()
  // Why the tab's last navigation was stopped, for the navigate call to report.
  private readonly blocked = new Map<string, GateOutcome>()
  private readonly sessions = new WeakMap<GatedSession, TabReach>()
  private readonly names = new NearNames()

  constructor(
    private readonly tabOf: (webContentsId: number) => GatedTab | null,
    private readonly ask: (host: HostKey, check: HostCheck) => void
  ) {}

  // Once per session: a session takes a single listener, and every tab in it shares this one. Set
  // anew for one that has gone to a machine with another reach. Another machine's tabs are held to
  // theirs in a frame as well: a snapshot reads what is in one.
  install(session: GatedSession, reach: TabReach = 'here'): void {
    if (this.sessions.get(session) === reach) return
    this.sessions.set(session, reach)
    session.webRequest.onBeforeRequest(reach === 'here' ? { urls: ['<all_urls>'], types: ['mainFrame'] } : { urls: ['<all_urls>'], types: ['mainFrame', 'subFrame'] }, (request, callback) => {
      const refuse = (tab: GatedTab | null) => {
        if (tab && !tab.popup && request.resourceType === 'mainFrame') this.blocked.set(tab.id, 'refused')
        callback({ cancel: true })
      }
      const tabNow = () => request.webContentsId === undefined ? null : this.tabOf(request.webContentsId)
      const tab = tabNow()
      // Conversation (agent) tabs may only navigate top-level frames to http, https, or about:blank.
      if (tab && request.resourceType === 'mainFrame' && (tab.conversationId !== null ? !isAllowedNavigationUrl(request.url) : !isPageAddress(request.url))) {
        refuse(tab)
        return
      }
      if (refused(reach, request.url)) {
        // The developer tools of a tab are a page of its session, and no tab.
        if (!tab && request.url.startsWith('devtools://')) {
          callback({})
          return
        }
        refuse(tab)
        return
      }
      if (reach === 'plugin-elsewhere' && /^https?:/i.test(request.url)) {
        void this.names.leadsHere(request.url, session).then((near) => near ? refuse(tabNow()) : this.pass(request, callback))
      } else this.pass(request, callback)
    })
  }

  // Lets a request through, a top frame's once core has said so.
  private pass(request: GatedRequest, callback: (response: CallbackResponse) => void): void {
    const host = gatedHost(request)
    const tab = host && request.webContentsId !== undefined ? this.tabOf(request.webContentsId) : null
    if (!host || !tab) {
      callback({})
      return
    }
    void this.check(tab.host, { checkId: randomUUID(), tabId: tab.id, conversationId: tab.conversationId, host, url: request.url }).then((outcome) => {
      if (outcome === 'done') {
        callback({})
      } else {
        if (!tab.popup) this.blocked.set(tab.id, outcome)
        callback({ cancel: true })
      }
    })
  }

  // Whether an address a plugin of another machine's asks for leads to this computer after all.
  leadsHere(url: string, session: NameResolver): Promise<boolean> {
    return this.names.leadsHere(url, session)
  }

  private check(host: HostKey, check: HostCheck): Promise<BrowserNavigationOutcome> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(check.checkId)
        resolve('awaiting-host')
      }, BROWSER_HOST_DECISION_WAIT_MS)
      this.pending.set(check.checkId, {
        host,
        resolve: (allow) => {
          clearTimeout(timer)
          this.pending.delete(check.checkId)
          resolve(allow ? 'done' : 'denied')
        },
        timer
      })
      this.ask(host, check)
    })
  }

  // Only the core that was asked can answer; another's answer is as one to no check.
  resolve(host: HostKey, checkId: string, allow: boolean): void {
    const entry = this.pending.get(checkId)
    if (entry?.host === host) entry.resolve(allow)
  }

  // The outcome of the tab's last blocked navigation, once; done when nothing was blocked.
  takeOutcome(tabId: string): GateOutcome {
    const outcome = this.blocked.get(tabId) ?? 'done'
    this.blocked.delete(tabId)
    return outcome
  }

  cancel(host: HostKey): void {
    for (const entry of this.pending.values()) if (entry.host === host) entry.resolve(false)
  }

  cancelAll(): void {
    for (const entry of this.pending.values()) entry.resolve(false)
  }
}
