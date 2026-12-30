import { PROTOCOL_VERSION, type AgentPreviewRef, type PluginPageFiles } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import type { BackendAccess } from '../../../shared/backend-location'
import type { GatewayApi } from './gateway-api'
import type { NotificationAccess, WebClient } from './web-client'

// window.antumi in a browser: the part of the desktop's native surface a page can answer for, over
// the web gateway. What is left out needs the desktop, and the interface hides it as it does for a
// main older than the renderer.
type Bridge = NonNullable<Window['antumi']>

// The built-in browser's tabs live in the desktop app, and who may reach this backend is settled
// there (webMayCall): to this page core has none of it.
const LACKS: ReadonlySet<string> = new Set([
  'browser', 'browser-collaboration', 'browser-file-transfers', 'browser-sites', 'browser-sites-add', 'browser-history', 'bookmarks',
  'mobile', 'wechat-remote', 'wechat-agents',
  // Their screens come over a loopback socket of core's machine.
  'devices'
])

const ACCESS: BackendAccess = { where: null, filesHere: false }

export type WebPageUi = {
  // The sign-in page, over whatever is on screen, until this browser is signed in again.
  askSignIn(): void
  sayUpdated(): void
  dropProblem(problem: 'too-large' | 'failed'): Promise<string>
}

type NoticeLike = { title: string; body: string; target?: unknown }

function isNotice(value: unknown): value is NoticeLike {
  return typeof value === 'object' && value !== null && 'title' in value && typeof value.title === 'string' && 'body' in value && typeof value.body === 'string'
}

function notificationAccess(): NotificationAccess {
  // Over plain http it reads as denied, though no setting of the browser's would allow it.
  if (typeof Notification === 'undefined' || globalThis.isSecureContext === false) return 'unsupported'
  return Notification.permission === 'default' ? 'undecided' : Notification.permission
}

export function createWebBridge(api: GatewayApi, ui: WebPageUi, build: string | null): Bridge {
  const dropped = new Map<string, File>()
  const clicked = new Set<(target: unknown) => void>()

  const web: WebClient = {
    lacks: LACKS,
    deviceId: api.deviceId,
    rpcTarget: api.socketTarget,
    fileUrl: api.fileUrl,
    frameUrl: api.frameUrl,
    isFrameUrl: api.isFrameUrl,
    notificationAccess,
    async allowNotifications() {
      if (notificationAccess() === 'undecided') await Notification.requestPermission().catch(() => {})
      return notificationAccess()
    },
    signedOut() {
      const held = api.token()
      if (held) api.forget(held)
      location.reload()
    }
  }

  return {
    platform: 'web',
    web,
    onFullScreenChange: () => () => {},
    // The backend whose gateway served this page, and no other. Which hosts the desktop app is connected
    // to is not a browser's to change, so there is nothing here that would.
    hosts: () => Promise.resolve([{ key: 'local', location: { kind: 'local' }, name: null, on: true, access: ACCESS, state: 'up', problem: null, version: null, newer: false, mismatch: null, distro: null }]),
    async getCoreEndpoint() {
      const answer = await api.session()
      if (answer.kind === 'signed-out') ui.askSignIn()
      const token = api.token()
      if (answer.kind !== 'ok' || !token) return null
      if (build && answer.session.build !== build) ui.sayUpdated()
      const port = Number(location.port) || (location.protocol === 'https:' ? 443 : 80)
      return { port, token, pid: 0, protocolVersion: PROTOCOL_VERSION }
    },
    backendAccess: () => Promise.resolve(ACCESS),
    // The backend's folders are listed through core (askServerFolder); this machine's say nothing there.
    pickFolder: () => Promise.resolve(null),
    setTheme: () => Promise.resolve(),

    agentPreviewCreate: async (_host: HostKey, reference: AgentPreviewRef) => (await api.createFrame({ kind: 'preview', ...reference }))?.id ?? null,
    agentPreviewRemove: api.removeFrame,
    visualizationCreate: async (document: string) => (await api.createFrame({ kind: 'document', document }))?.url ?? null,
    visualizationRemove: api.removeFrame,
    pluginPageCreate: async (page: PluginPageFiles) => (await api.createFrame({ kind: 'plugin', page }))?.url ?? null,
    pluginPageRemove: api.removeFrame,

    // A browser never says where a file is: its contents go to the backend instead, under a name of our own.
    pathForFile: () => '',
    localPathForFile(file: File) {
      const key = crypto.randomUUID()
      dropped.set(key, file)
      return key
    },
    async putDropped(_host, key: string) {
      const file = dropped.get(key)
      dropped.delete(key)
      const answer = file ? await api.drop(file) : { problem: 'failed' as const }
      return 'path' in answer ? answer : { error: await ui.dropProblem(answer.problem) }
    },

    async notify(host: HostKey, notice: unknown) {
      if (notificationAccess() !== 'granted' || !isNotice(notice)) return
      const { title, body, target } = notice
      // The same news in two tabs is one notification.
      const shown = new Notification(title, { body, tag: JSON.stringify([target, title, body]) })
      shown.onclick = () => {
        window.focus()
        for (const listener of clicked) listener({ host, target })
        shown.close()
      }
    },
    async setBadge(count: number) {
      document.title = count > 0 ? `(${count}) Antumi` : 'Antumi'
    },
    onNotificationClick(listener: (click: unknown) => void) {
      clicked.add(listener)
      return () => clicked.delete(listener)
    }
  }
}
