import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { promises as dns } from 'node:dns'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { z } from 'zod'
import type { CredentialStore } from './credential-store'
import { publicNetworkAddress } from './public-network-address'
import { Rejection } from './rejection'

// MCP's authorization for a remote server that answers 401 (RFC 9728, RFC 8414, RFC 7591, OAuth 2.1 with PKCE): the server's refusal
// names its resource metadata, that names the authorization server, Antumi registers itself there unless the user gave a client
// ID, the user signs in at the page it opens, and the browser is sent back to an address on this machine. The tokens are kept
// under the server's name in the credential store and renewed from the refresh token; no agent ever sees them.

// Where a server's tokens come from, and what they are for.
export type McpGrant = { authorization: string; token: string; clientId: string; clientSecret: string | null; resource: string; scope: string | null }
export type McpTokens = { access: string; refresh: string | null; expires: number }
export type McpAuth = McpGrant & McpTokens

// The sign-in of each remote server is a record of its own beside the server's other secrets: the two are written by different
// hands (a sign-in and an edit), and only the edit rebuilds the server's record.
export const MCP_SIGN_IN = 'mcp-sign-in'

const SIGN_IN_MS = 5 * 60_000
const FETCH_MS = 15_000
const REDIRECT_PATH = '/callback'

const ResourceMetadata = z.looseObject({ authorization_servers: z.array(z.string()).optional(), scopes_supported: z.array(z.string()).optional() })
const AuthorizationServer = z.looseObject({
  issuer: z.string().optional(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional()
})
const Client = z.looseObject({ client_id: z.string(), client_secret: z.string().optional() })
const Grant = z.looseObject({ authorization: z.string(), token: z.string(), clientId: z.string(), clientSecret: z.string().nullable(), resource: z.string(), scope: z.string().nullable() })
const TokenReply = z.looseObject({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number().optional() })

// The authorization server refusing what was asked of it, as against it being out of reach.
export class McpOAuthRefused extends Error {
  readonly refused = true
}

const JSON_HEADERS = { accept: 'application/json' }

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost')
}

export async function assertSafeOAuthUrl(raw: string, resource: URL, checkDns: boolean): Promise<URL> {
  let url: URL
  try { url = new URL(raw) } catch { throw new Rejection('mcp-sign-in-unsupported', '这个服务器的登录服务给出的地址无效') }
  if (url.username || url.password) throw new Rejection('mcp-sign-in-unsupported', '这个服务器的登录服务给出的地址包含非法凭据')
  const localResource = isLoopbackHost(resource.hostname)
  if (localResource) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Rejection('mcp-sign-in-unsupported', '这个服务器的登录服务给出的地址不是 http(s)')
    return url
  }
  if (url.protocol !== 'https:') throw new Rejection('mcp-sign-in-unsupported', '远程登录服务必须使用 https 地址')
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (isLoopbackHost(hostname)) throw new Rejection('mcp-sign-in-unsupported', '远程登录服务不能指向本机地址')
  if (isIP(hostname)) {
    if (!publicNetworkAddress(hostname)) throw new Rejection('mcp-sign-in-unsupported', '远程登录服务不能指向内网地址')
    return url
  }
  if (checkDns) {
    const resolved = await dns.lookup(hostname, { all: true }).catch(() => null)
    if (resolved && resolved.some((entry) => !publicNetworkAddress(entry.address))) {
      throw new Rejection('mcp-sign-in-unsupported', '远程登录服务解析到了非公网地址')
    }
  }
  return url
}

async function readJson(url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<unknown> {
  const response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(FETCH_MS) })
  if (!response.ok) throw new McpOAuthRefused(`HTTP ${response.status}`)
  return response.json()
}

// What the server's refusal said: the address of its resource metadata, and the scope it wants.
export function refusalChallenge(challenge: string | null): { metadata: string | null; scope: string | null } {
  const params = Object.fromEntries([...(challenge ?? '').matchAll(/([A-Za-z][A-Za-z_-]*)="([^"]*)"/g)].map((match) => [match[1]!.toLowerCase(), match[2]!]))
  return { metadata: params.resource_metadata ?? null, scope: params.scope ?? null }
}

// The documents RFC 9728 and RFC 8414 have a server publish, nearest its own path first.
function wellKnown(base: URL, kind: string): string[] {
  const name = base.pathname.replace(/\/+$/, '')
  return name ? [`${base.origin}/.well-known/${kind}${name}`, `${base.origin}/.well-known/${kind}`] : [`${base.origin}/.well-known/${kind}`]
}

// The first document that is there, as the schema reads it; none is null.
async function findDocument<T extends z.ZodType>(addresses: readonly string[], schema: T, fetchImpl: typeof fetch): Promise<z.infer<T> | null> {
  for (const address of addresses) {
    const parsed = schema.safeParse(await readJson(address, { headers: JSON_HEADERS }, fetchImpl).catch(() => null))
    if (parsed.success) return parsed.data
  }
  return null
}

// secretKept: the authorization server has no public clients, so the one registered keeps a secret.
export type McpGrantServer = Omit<McpGrant, 'clientId' | 'clientSecret'> & { registration: string | null; secretKept: boolean }

// Where a server's sign-in goes. The metadata the refusal names is read first; without one, the well-known addresses are tried, and
// a server that publishes none is taken to sit in front of its own authorization server, as the first MCP authorization did.
export async function findGrantServer(resource: string, challenge: string | null, fetchImpl: typeof fetch = fetch): Promise<McpGrantServer> {
  const target = new URL(resource)
  const checkDns = fetchImpl === fetch
  const named = refusalChallenge(challenge)
  const tried = named.metadata
    ? [(await assertSafeOAuthUrl(named.metadata, target, checkDns)).href]
    : wellKnown(target, 'oauth-protected-resource')
  const metadata = await findDocument(tried, ResourceMetadata, fetchImpl)
  const servers = metadata?.authorization_servers ?? []
  const issuer = await assertSafeOAuthUrl(servers[0] ?? target.origin, target, checkDns)
  const server = await findDocument([...wellKnown(issuer, 'oauth-authorization-server'), `${issuer.origin}/.well-known/openid-configuration`], AuthorizationServer, fetchImpl)
  if (!server) throw new Rejection('mcp-sign-in-unsupported', '这个服务器的登录服务没有说明怎么登录')
  if (server.issuer && server.issuer.replace(/\/+$/, '') !== issuer.href.replace(/\/+$/, '')) throw new Rejection('mcp-sign-in-unsupported', '这个服务器的登录服务报的身份和它的地址不一致')
  await assertSafeOAuthUrl(server.authorization_endpoint, target, checkDns)
  await assertSafeOAuthUrl(server.token_endpoint, target, checkDns)
  if (server.registration_endpoint) await assertSafeOAuthUrl(server.registration_endpoint, target, checkDns)
  const methods = server.token_endpoint_auth_methods_supported
  const registration = server.registration_endpoint ?? null
  return { authorization: server.authorization_endpoint, token: server.token_endpoint, registration, secretKept: registration !== null && methods !== undefined && !methods.includes('none'), resource, scope: named.scope ?? metadata?.scopes_supported?.join(' ') ?? null }
}

// Registers Antumi at the authorization server as a public client, which keeps no secret (RFC 7591).
export async function registerClient(registration: string, redirectUri: string, secretKept: boolean, fetchImpl: typeof fetch = fetch): Promise<{ clientId: string; clientSecret: string | null }> {
  const body = { client_name: 'Antumi', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: secretKept ? 'client_secret_post' : 'none' }
  const reply = Client.safeParse(await readJson(registration, { method: 'POST', headers: { ...JSON_HEADERS, 'content-type': 'application/json' }, body: JSON.stringify(body) }, fetchImpl).catch(() => null))
  if (!reply.success) throw new McpOAuthRefused('登录服务没有登记这个客户端')
  // A public client has no secret to keep, whatever the server hands back with it.
  return { clientId: reply.data.client_id, clientSecret: secretKept ? reply.data.client_secret ?? null : null }
}

export function newSignIn(): { state: string; verifier: string } {
  return { state: randomBytes(24).toString('base64url'), verifier: randomBytes(32).toString('base64url') }
}

export function authorizeUrl(grant: McpGrant, redirectUri: string, { state, verifier }: { state: string; verifier: string }): string {
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const url = new URL(grant.authorization)
  url.search = new URLSearchParams({
    response_type: 'code', client_id: grant.clientId, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256',
    resource: grant.resource, ...(grant.scope ? { scope: grant.scope } : {})
  }).toString()
  return url.href
}

async function askForTokens(grant: McpGrant, form: Record<string, string>, now: number, fetchImpl: typeof fetch): Promise<McpTokens> {
  const body = new URLSearchParams({ ...form, client_id: grant.clientId, ...(grant.clientSecret ? { client_secret: grant.clientSecret } : {}), resource: grant.resource })
  const response = await fetchImpl(grant.token, { method: 'POST', redirect: 'error', headers: { ...JSON_HEADERS, 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: AbortSignal.timeout(FETCH_MS) })
  let reply: unknown = null
  try { reply = await response.json() } catch { /* said by the status */ }
  const parsed = TokenReply.safeParse(reply)
  if (!response.ok || !parsed.success) {
    const said = z.looseObject({ error_description: z.string().optional(), error: z.string().optional() }).safeParse(reply)
    throw new McpOAuthRefused(`登录服务没有给出令牌${said.success ? `（${said.data.error_description ?? said.data.error ?? response.status}）` : `（${response.status}）`}`)
  }
  return { access: parsed.data.access_token, refresh: parsed.data.refresh_token ?? null, expires: parsed.data.expires_in === undefined ? 0 : now + parsed.data.expires_in * 1000 }
}

// The code the browser was sent back with, for the tokens it stands for.
export const exchangeCode = (grant: McpGrant, code: string, redirectUri: string, verifier: string, now: number, fetchImpl: typeof fetch = fetch): Promise<McpTokens> =>
  askForTokens(grant, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }, now, fetchImpl)

// A new access token from the refresh token; one the server does not give again is kept.
export async function refreshTokens(auth: McpAuth, now: number, fetchImpl: typeof fetch = fetch): Promise<McpTokens> {
  if (!auth.refresh) throw new McpOAuthRefused('登录已过期')
  const tokens = await askForTokens(auth, { grant_type: 'refresh_token', refresh_token: auth.refresh }, now, fetchImpl)
  return { ...tokens, refresh: tokens.refresh ?? auth.refresh }
}

export function signInPayload(auth: McpAuth): Record<string, string> {
  const { clientId, clientSecret, ...grant } = auth
  return { access: auth.access, refresh: auth.refresh ?? '', expires: String(auth.expires), grant: JSON.stringify({ ...grant, clientId, clientSecret: clientSecret ?? null }) }
}

export function readAuth(payload: Record<string, string> | null | undefined): McpAuth | null {
  if (!payload?.access) return null
  let saved: unknown
  try { saved = JSON.parse(payload.grant ?? '') } catch { return null }
  const grant = Grant.safeParse(saved)
  if (!grant.success) return null
  return { ...grant.data, access: payload.access, refresh: payload.refresh || null, expires: Number(payload.expires) || 0 }
}

// Waits at an address on this machine for the authorization server to send the user back (RFC 8252, the loopback redirect), and
// gives the code and the state the page came with: neither when the user came back without them, or nobody came for five minutes.
export function listenForCode(): Promise<{ redirectUri: string; returned: Promise<{ code: string | null; state: string | null }>; close: () => void }> {
  return new Promise((resolve, reject) => {
    let done: (returned: { code: string | null; state: string | null }) => void = () => {}
    const returned = new Promise<{ code: string | null; state: string | null }>((settle) => { done = settle })
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== REDIRECT_PATH) return response.writeHead(404).end()
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      response.end('<!doctype html><title>Antumi</title><p>Antumi 已收到授权，可以回到 Antumi。</p><p>Antumi has the sign-in. You can return to Antumi.</p>')
      done({ code: url.searchParams.get('code'), state: url.searchParams.get('state') })
      server.close()
    })
    const timer = setTimeout(() => { done({ code: null, state: null }); server.close() }, SIGN_IN_MS)
    timer.unref()
    server.on('error', (error) => { clearTimeout(timer); reject(error) })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({ redirectUri: `http://127.0.0.1:${port}${REDIRECT_PATH}`, returned, close: () => { clearTimeout(timer); done({ code: null, state: null }); server.close() } })
    })
  })
}

export function sameState(given: string | null, expected: string): boolean {
  if (!given) return false
  const left = Buffer.from(given), right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

// Renews a sign-in whose access token was refused, and keeps the new tokens where the sign-in is kept. One renewed elsewhere in
// the meantime (core and an agent's launcher may both meet the refusal) is taken as it is. Null when the sign-in is gone for good:
// the user has to sign in again.
export async function renewSignIn(load: () => Promise<Pick<CredentialStore, 'get' | 'set'>>, name: string, refused: string, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<McpAuth | null> {
  const credentials = await load()
  const auth = readAuth(credentials.get(MCP_SIGN_IN, name)?.payload)
  if (!auth) return null
  if (auth.access !== refused) return auth
  if (!auth.refresh) return null
  let tokens: McpTokens
  try {
    tokens = await refreshTokens(auth, now, fetchImpl)
  } catch (error) {
    if (!(error instanceof McpOAuthRefused)) throw error
    // Refused because another process used the refresh token first: what it kept is the sign-in now.
    const meanwhile = readAuth((await load()).get(MCP_SIGN_IN, name)?.payload)
    return meanwhile && meanwhile.access !== refused ? meanwhile : null
  }
  const next = { ...auth, ...tokens }
  await credentials.set(MCP_SIGN_IN, name, { kind: MCP_SIGN_IN, payload: signInPayload(next), account: null, updatedAt: now })
  return next
}

export type McpSignInState = { state: 'none' | 'waiting' | 'done' | 'failed'; error: string | null }

// The sign-in of each remote server: begun from the settings page, finished when the browser comes back, and kept for the agents
// to reach the server with. A sign-in begun again takes the place of one still waiting.
export class McpSignIns {
  private readonly states = new Map<string, McpSignInState>()
  private readonly closers = new Map<string, () => void>()

  constructor(
    private readonly credentials: Pick<CredentialStore, 'get' | 'set' | 'delete'>,
    private readonly changed: () => void = () => {},
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now
  ) {}

  state(name: string): McpSignInState {
    return this.states.get(name) ?? { state: 'none', error: null }
  }

  // The server is gone or its address changed: a sign-in waiting or kept no longer belongs to anything.
  async forget(name: string): Promise<void> {
    this.closers.get(name)?.()
    this.closers.delete(name)
    this.states.delete(name)
    if (this.credentials.get(MCP_SIGN_IN, name)) await this.credentials.delete(MCP_SIGN_IN, name)
  }

  async begin(server: { name: string; transport: { type: 'http'; url: string; clientId?: string | null } }): Promise<{ url: string }> {
    const { name } = server
    this.closers.get(name)?.()
    const listener = await listenForCode()
    const mine: McpSignInState = { state: 'waiting', error: null }
    this.states.set(name, mine)
    this.closers.set(name, listener.close)
    try {
      // Asked without a token, the server says in its refusal where it is signed in at.
      const refused = await this.fetchImpl(server.transport.url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }), signal: AbortSignal.timeout(FETCH_MS) })
      const found = await findGrantServer(server.transport.url, refused.status === 401 ? refused.headers.get('www-authenticate') : null, this.fetchImpl)
      const given = server.transport.clientId?.trim()
      const client = given
        ? { clientId: given, clientSecret: null }
        : found.registration
          ? await registerClient(found.registration, listener.redirectUri, found.secretKept, this.fetchImpl)
          : null
      if (!client) throw new Rejection('mcp-sign-in-client-id', '这个登录服务不接受自动登记：请在「编辑」里填写它给的客户端 ID，再登录')
      const grant: McpGrant = { authorization: found.authorization, token: found.token, resource: found.resource, scope: found.scope, ...client }
      const proof = newSignIn()
      void listener.returned.then(async ({ code, state }) => {
        this.closers.delete(name)
        if (this.states.get(name) !== mine) return
        try {
          if (!code) throw new Error('没有等到浏览器返回，请重新登录')
          if (!sameState(state, proof.state)) throw new Error('浏览器返回的授权不对，请重新登录')
          const tokens = await exchangeCode(grant, code, listener.redirectUri, proof.verifier, this.now(), this.fetchImpl)
          await this.credentials.set(MCP_SIGN_IN, name, { kind: MCP_SIGN_IN, payload: signInPayload({ ...grant, ...tokens }), account: null, updatedAt: this.now() })
          this.states.set(name, { state: 'done', error: null })
        } catch (error) {
          this.states.set(name, { state: 'failed', error: error instanceof Error ? error.message : String(error) })
        }
        this.changed()
      })
      return { url: authorizeUrl(grant, listener.redirectUri, proof) }
    } catch (error) {
      listener.close()
      this.closers.delete(name)
      this.states.set(name, { state: 'failed', error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }
}
