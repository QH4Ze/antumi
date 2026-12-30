import { z } from 'zod'
import { PluginPageFiles } from './plugin'
import { AgentPreviewRef } from './visualization'
import type { RpcMethod, RpcNotificationName } from './rpc'

// Web access (docs/WEB.md): the desktop's interface in a browser, served by a gateway core starts
// beside itself. What core, the gateway and both clients share about it lives here.

export const WEB_DEFAULT_PORT = 7840
export const WebPort = z.number().int().min(1024).max(65535)

// The private IPv4 ranges and CGNAT, as a URL spells a host.
const LAN_HOST = /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d+)+$/

// An address of the user's own the gateway is reached at: https, from a reverse proxy or Tailscale,
// or plain http at this machine's address on the local network. Nothing protects http on the way,
// so it is never taken for a name or a public address.
export const WebOrigin = z.string().trim().max(300).transform((text, context) => {
  try {
    const url = new URL(text)
    if ((url.protocol === 'https:' || (url.protocol === 'http:' && LAN_HOST.test(url.hostname))) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch {
    // Refused below.
  }
  context.addIssue({ code: 'custom', message: 'an https:// address, or http:// with a local network IP, without a path' })
  return z.NEVER
})
export const WEB_ORIGINS_MAX = 8

// missing-files: core has no interface files of its own version to serve (a backend on another
// machine gets them from the app: web.provideFiles).
export const WebAccessState = z.enum(['off', 'starting', 'running', 'missing-files', 'failed'])
export type WebAccessState = z.infer<typeof WebAccessState>

// One signed-in browser. Core keeps only a hash of its token.
export const WebDevice = z.object({
  id: z.string(),
  name: z.string(),
  signedInAt: z.number(),
  lastSeenAt: z.number(),
  online: z.boolean(),
  // The phone that let it in; absent for one signed in with a link.
  approvedBy: z.string().optional()
})
export type WebDevice = z.infer<typeof WebDevice>

export const WebAccessStatus = z.object({
  enabled: z.boolean(),
  port: z.number().int(),
  state: WebAccessState,
  // Why it failed: port-in-use, or the program's own words.
  error: z.string().nullable(),
  origins: z.array(z.string()),
  // Whether other machines of the local network may connect: a proxy, or a browser by http://IP. Absent from a core that
  // has no web.setLanProxy.
  lanProxy: z.boolean().optional(),
  devices: z.array(WebDevice)
})
export type WebAccessStatus = z.infer<typeof WebAccessStatus>

// A link that signs one browser in, once.
export const WebSignIn = z.object({ code: z.string(), expiresAt: z.number() })
export type WebSignIn = z.infer<typeof WebSignIn>

const SIGN_IN = '#sign-in='

// The code goes in the fragment, which a browser never sends: it stays out of every proxy's log.
export function webSignInUrl(origin: string, code: string): string {
  return `${origin}/${SIGN_IN}${encodeURIComponent(code)}`
}

export function webSignInCode(hash: string): string | null {
  if (!hash.startsWith(SIGN_IN)) return null
  try {
    return decodeURIComponent(hash.slice(SIGN_IN.length)) || null
  } catch {
    return null
  }
}

// Signing in with a phone (docs/WEB.md, 扫码登录): the page shows a code, as a QR code and as digits
// to type, and a paired phone that operates lets it in. The code only names the waiting page: who
// reads it off the screen gets nothing without such a phone.
export const WebScanCode = z.string().regex(/^\d{8}$/)
// What the phone shows before the user answers: which browser, and the address it has open.
export const WebScanRequest = z.object({ name: z.string(), origin: z.string(), expiresAt: z.number() })
export type WebScanRequest = z.infer<typeof WebScanRequest>

const SCAN_LINK = /^antumi:\/\/web\?c=([\w-]{1,100})&code=(\d{8})$/

// `computer` is the mobileDeviceId of the computer's own key, so a phone paired with several asks
// the right one, and the page gives no key away.
export function encodeWebScanLink({ computer, code }: { computer: string; code: string }): string {
  return `antumi://web?c=${computer}&code=${code}`
}

export function decodeWebScanLink(text: string): { computer: string; code: string } | null {
  const match = SCAN_LINK.exec(text.trim())
  return match?.[1] && match[2] ? { computer: match[1], code: match[2] } : null
}

// web-build.json beside the interface files: which build they are. Core serves only files of its
// own version; `build` tells two builds of one version apart.
export const WebBuild = z.object({ version: z.string().min(1).max(100), build: z.string().min(1).max(200) })
export type WebBuild = z.infer<typeof WebBuild>

// The gateway's HTTP requests and answers (docs/WEB.md, 接口).
export const WebSignInRequest = z.object({ code: z.string().min(1).max(200), name: z.string().trim().min(1).max(100) })
export type WebSignInRequest = z.infer<typeof WebSignInRequest>
export const WebSignedIn = z.object({ token: z.string(), deviceId: z.string() })
export type WebSignedIn = z.infer<typeof WebSignedIn>
export const WebScanOpenRequest = z.object({ name: WebSignInRequest.shape.name })
// `token` is kept by the page alone, and signs it in once a phone has let it in.
export const WebScanOpened = z.object({ code: WebScanCode, link: z.string(), token: z.string() })
export type WebScanOpened = z.infer<typeof WebScanOpened>
export const WebScanWaitRequest = z.object({ token: z.string().min(1).max(200) })
// waiting: nothing yet, ask again.
export const WebScanState = z.enum(['waiting', 'allowed', 'refused', 'expired'])
export type WebScanState = z.infer<typeof WebScanState>
export const WebScanAnswer = z.object({ state: WebScanState })
export type WebScanAnswer = z.infer<typeof WebScanAnswer>
export const WebSession = z.object({
  deviceId: z.string(),
  // Which build of the interface the gateway serves now; a page of another one asks for a reload.
  build: z.string(),
  // The path under which this browser's pictures from the backend's disk are served.
  files: z.string()
})
export type WebSession = z.infer<typeof WebSession>

// Chosen by a page when it loads. What it registers goes with it.
export const WebPageId = z.string().uuid()
export const MAX_WEB_DOCUMENT_BYTES = 6_000_000
export const WebFrameRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('preview'), pageId: WebPageId, ...AgentPreviewRef.shape }),
  z.object({ kind: z.literal('document'), pageId: WebPageId, document: z.string().max(MAX_WEB_DOCUMENT_BYTES) }),
  z.object({ kind: z.literal('plugin'), pageId: WebPageId, page: PluginPageFiles })
])
export type WebFrameRequest = z.infer<typeof WebFrameRequest>
// `url` is a path on the gateway: /frame/<id>/ and then what the frame opens first.
export const WebFrame = z.object({ id: z.string(), url: z.string() })
export type WebFrame = z.infer<typeof WebFrame>

export const MAX_WEB_DROP_BYTES = 100 * 1024 * 1024
export const MAX_WEB_DOWNLOAD_BYTES = 100 * 1024 * 1024
export const WebDrop = z.object({ path: z.string() })
export type WebDrop = z.infer<typeof WebDrop>

// The WebSocket subprotocols the page offers. The token goes there rather than in the address,
// which proxies log. Only WEB_SUBPROTOCOL is ever answered.
export const WEB_SUBPROTOCOL = 'antumi-web'
export const WEB_TOKEN_SUBPROTOCOL = 'antumi-token.'
export const WEB_PAGE_SUBPROTOCOL = 'antumi-page.'

// A signed-in browser drives Antumi as the desktop does, with a terminal and all, so this is no
// security boundary. What it may not do is widen who can reach this computer: that stays with who
// sits at it. By prefix, so a method added to these areas is refused until it is listed here.
const REMOTE_ACCESS = ['web.', 'mobile.', 'wechatRemote.'] as const
const WEB_MAY_CALL: ReadonlySet<RpcMethod> = new Set<RpcMethod>([
  'web.status',
  // Its own sign-in only; core refuses another's.
  'web.revoke',
  // Not about access: what the composer completes and what a conversation starts with.
  'mobile.draftCompletions',
  'mobile.projectFolders'
])

export function webMayCall(method: RpcMethod): boolean {
  return WEB_MAY_CALL.has(method) || !REMOTE_ACCESS.some((prefix) => method.startsWith(prefix))
}

// A phone's pairing code travels with mobile.changed.
const WEB_WITHHELD: ReadonlySet<RpcNotificationName> = new Set<RpcNotificationName>(['mobile.changed', 'wechatRemote.changed'])

export function webMayHear(name: RpcNotificationName): boolean {
  return !WEB_WITHHELD.has(name)
}
