import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { McpServerInput } from '@antumi/protocol'
import { CredentialStore } from './credential-store'
import { userMcpServer } from './antumi-mcp-server'
import { McpSignIns, MCP_SIGN_IN, assertSafeOAuthUrl, listenForCode, readAuth, refusalChallenge, renewSignIn, signInPayload } from './mcp-oauth'
import { McpServerStore } from './mcp-servers'

// A remote MCP server in front of an authorization server, as MCP's authorization has them: the server's refusal names its
// resource metadata, that names the authorization server, which registers clients, takes the code and renews the tokens.
type World = {
  mcp: string
  auth: string
  registrations: unknown[]
  tokens: Record<string, string>[]
  pages: string[]
  // The access token the server takes; `refuse` takes none.
  accept: (token: string | null) => boolean
  // What the authorization server publishes; a test takes the registration endpoint away.
  publish: Record<string, unknown>
  seen: string[]
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
}

const body = (request: import('node:http').IncomingMessage) => new Promise<string>((resolve) => {
  let text = ''
  request.on('data', (chunk: Buffer) => { text += chunk.toString() })
  request.on('end', () => resolve(text))
})

async function world(): Promise<{ servers: Server[]; urls: World }> {
  const state: World = { mcp: '', auth: '', registrations: [], tokens: [], pages: [], accept: (token) => token === 'acc-1', publish: {}, seen: [] }
  const auth = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const json = (value: unknown, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json({ issuer: state.auth, authorization_endpoint: `${state.auth}/authorize`, token_endpoint: `${state.auth}/token`, registration_endpoint: `${state.auth}/register`, code_challenge_methods_supported: ['S256'], ...state.publish })
    }
    if (url.pathname === '/register') { state.registrations.push(JSON.parse(await body(request))); return json({ client_id: 'antumi-1', client_secret: 'kept-1' }, 201) }
    if (url.pathname === '/token') {
      const form = Object.fromEntries(new URLSearchParams(await body(request)))
      state.tokens.push(form)
      if (form.grant_type === 'authorization_code' && (form.code !== 'code-1' || form.code_verifier === undefined)) return json({ error: 'invalid_grant', error_description: 'code 已用过' }, 400)
      if (form.grant_type === 'refresh_token' && form.refresh_token !== 'ref-1') return json({ error: 'invalid_grant' }, 400)
      return json({ access_token: form.grant_type === 'refresh_token' ? 'acc-2' : 'acc-1', refresh_token: 'ref-1', expires_in: 3600, token_type: 'bearer' })
    }
    json({ error: 'not found' }, 404)
  })
  const mcp = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/.well-known/oauth-protected-resource') {
      return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ resource: state.mcp, authorization_servers: [state.auth], scopes_supported: ['mcp:read'], bearer_methods_supported: ['header'] }))
    }
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? null
    state.seen.push(token ?? '')
    if (!state.accept(token)) return response.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${state.mcp.replace('/mcp', '')}/.well-known/oauth-protected-resource", scope="mcp:read"` }).end(JSON.stringify({ error: 'unauthorized', error_description: 'Bearer token required' }))
    const message = JSON.parse(await body(request))
    if (message.id === undefined) return response.writeHead(202).end()
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: message.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {} } : { tools: [{ name: 'search', description: 'Searches' }] } }))
  })
  state.auth = await listen(auth)
  state.mcp = `${await listen(mcp)}/mcp`
  return { servers: [auth, mcp], urls: state as World & { auth: string } }
}

let dir: string
let credentials: CredentialStore
let store: McpServerStore
let remote: World
let servers: Server[]

const remoteInput = (clientId?: string): McpServerInput => ({ name: 'devops', previousName: null, enabled: true, agents: ['claude'], transport: { type: 'http', url: remote.mcp, headers: [], ...(clientId ? { clientId } : {}) } })

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-mcp-oauth-'))
  credentials = new CredentialStore(path.join(dir, 'credentials.json'))
  await credentials.load()
  store = new McpServerStore(path.join(dir, 'mcp-servers.json'), credentials)
  await store.load()
  ;({ servers, urls: remote } = await world())
})
afterEach(() => { for (const server of servers) server.close(); rmSync(dir, { recursive: true, force: true }) })

// Signs in as the user would: the page's address is what the browser opens; the authorization server then sends it back.
async function signIn(clientId?: string): Promise<{ page: URL; state: string }> {
  const saved = store.list().some((server) => server.name === 'devops')
  await store.save({ ...remoteInput(clientId), previousName: saved ? 'devops' : null })
  const { url } = await store.signIn('devops')
  const page = new URL(url)
  const state = page.searchParams.get('state') ?? ''
  const back = new URL(page.searchParams.get('redirect_uri') ?? '')
  back.search = new URLSearchParams({ code: 'code-1', state }).toString()
  expect(await (await fetch(back)).text()).toContain('Antumi')
  for (let i = 0; i < 100 && store.signInState('devops').state === 'waiting'; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  return { page, state }
}

describe('signing in to a remote MCP server', () => {
  it('registers Antumi, sends the user to sign in with PKCE, and reaches the server with the token it is given', async () => {
    const { page } = await signIn()
    expect(store.signInState('devops')).toEqual({ state: 'done', error: null })
    expect(Object.fromEntries(page.searchParams)).toMatchObject({ response_type: 'code', client_id: 'antumi-1', code_challenge_method: 'S256', resource: remote.mcp, scope: 'mcp:read' })
    expect(page.origin + page.pathname).toBe(`${remote.auth}/authorize`)
    expect(page.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    expect(remote.registrations).toEqual([expect.objectContaining({ client_name: 'Antumi', redirect_uris: [page.searchParams.get('redirect_uri')], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' })])
    // The verifier that answers the challenge goes with the code, and nowhere else.
    expect(createHash('sha256').update(remote.tokens[0]!.code_verifier!).digest('base64url')).toBe(page.searchParams.get('code_challenge'))
    expect(remote.tokens[0]).toMatchObject({ grant_type: 'authorization_code', client_id: 'antumi-1', code: 'code-1', resource: remote.mcp })
    expect(remote.tokens[0]).not.toHaveProperty('client_secret')

    expect(store.list()).toMatchObject([{ name: 'devops', signedIn: true }])
    expect(await store.probe('devops')).toMatchObject({ ok: true, tools: [{ name: 'search' }] })
    expect(remote.seen.at(-1)).toBe('acc-1')
    // The tokens are in the credential file, not in the settings; an agent gets the server through Antumi's launcher.
    expect(readFileSync(path.join(dir, 'mcp-servers.json'), 'utf8')).not.toContain('acc-1')
    expect(credentials.get(MCP_SIGN_IN, 'devops')).toMatchObject({ payload: { access: 'acc-1', refresh: 'ref-1' } })
    expect(userMcpServer(dir, store.forAgent('claude')[0]!)).toMatchObject({ type: 'stdio', args: expect.arrayContaining(['--run', 'devops']) })
  })

  it('says a remote server that refuses for want of a sign-in needs one', async () => {
    await store.save(remoteInput())
    expect(await store.probe('devops')).toMatchObject({ ok: false, signInRequired: true, error: expect.stringContaining('HTTP 401') })
    expect(userMcpServer(dir, store.forAgent('claude')[0]!)).toMatchObject({ type: 'http', url: remote.mcp })
  })

  it('renews a refused token from the refresh token once, and keeps the new tokens', async () => {
    await signIn()
    remote.accept = (token) => token === 'acc-2'
    expect(await store.probe('devops')).toMatchObject({ ok: true })
    // initialize, the notice that follows it and tools/list, each with the renewed token.
    expect(remote.seen).toEqual(['', 'acc-1', 'acc-2', 'acc-2', 'acc-2'])
    expect(remote.tokens[1]).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'ref-1', client_id: 'antumi-1' })
    expect(readAuth(credentials.get(MCP_SIGN_IN, 'devops')?.payload)).toMatchObject({ access: 'acc-2', refresh: 'ref-1', token: `${remote.auth}/token`, clientId: 'antumi-1' })
  })

  it('still asks for a sign-in when the refresh token is refused as well', async () => {
    await signIn()
    remote.accept = () => false
    // The authorization server refuses the refresh token: the sign-in is gone.
    const auth = servers[0]!
    auth.removeAllListeners('request')
    auth.on('request', (_request, response) => { response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant' })) })
    expect(await store.probe('devops')).toMatchObject({ ok: false, signInRequired: true })
  })

  it('refuses a page that comes back with another state, and keeps nothing', async () => {
    await store.save(remoteInput())
    const { url } = await store.signIn('devops')
    console.log('REMOTE', JSON.stringify({ mcp: remote.mcp, auth: remote.auth }))
    const page = new URL(url)
    const back = new URL(page.searchParams.get('redirect_uri') ?? '')
    back.search = new URLSearchParams({ code: 'code-1', state: 'forged' }).toString()
    await fetch(back)
    for (let i = 0; i < 100 && store.signInState('devops').state === 'waiting'; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(store.signInState('devops')).toMatchObject({ state: 'failed', error: expect.stringContaining('授权不对') })
    expect(credentials.get(MCP_SIGN_IN, 'devops')).toBeNull()
    expect(remote.tokens).toEqual([])
  })

  it('asks for a client ID the user gives where the authorization server registers no clients', async () => {
    remote.publish = { registration_endpoint: undefined }
    await store.save(remoteInput())
    await expect(store.signIn('devops')).rejects.toMatchObject({ reason: 'mcp-sign-in-client-id' })
    expect(store.signInState('devops').state).toBe('failed')
    // Given one, the sign-in goes as that client.
    await store.save({ ...remoteInput('given-1'), previousName: 'devops' })
    const { page } = await signIn('given-1')
    expect(page.searchParams.get('client_id')).toBe('given-1')
    expect(remote.registrations).toEqual([])
    expect(remote.tokens[0]).toMatchObject({ client_id: 'given-1' })
    expect(store.list()).toMatchObject([{ transport: { type: 'http', clientId: 'given-1' } }])
  })

  it('takes a server that names its authorization server nowhere as sitting in front of its own', async () => {
    const bare = createServer(async (request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value))
      if (url.pathname === '/.well-known/oauth-authorization-server') return json({ issuer: '', authorization_endpoint: 'https://example.com/authorize', token_endpoint: `${remote.auth}/token` })
      json({ error: 'unauthorized' }, 401)
    })
    const base = await listen(bare)
    servers.push(bare)
    const signIns = new McpSignIns(credentials)
    const waiting = signIns.begin({ name: 'bare', transport: { type: 'http', url: `${base}/mcp`, clientId: 'given-1' } })
    // The loopback address waits for the page; the authorization endpoint is elsewhere, so nothing comes back.
    await expect(waiting).resolves.toMatchObject({ url: expect.stringContaining('https://example.com/authorize?') })
    await signIns.forget('bare')
    expect(signIns.state('bare')).toEqual({ state: 'none', error: null })
  })

  it('forgets the sign-in with the server, with a moved address, and on purpose; a rename carries it', async () => {
    await signIn()
    await store.save({ ...remoteInput(), previousName: 'devops', name: 'ops' })
    expect(credentials.get(MCP_SIGN_IN, 'devops')).toBeNull()
    expect(store.list()).toMatchObject([{ name: 'ops', signedIn: true }])
    await store.save({ ...remoteInput(), previousName: 'ops', name: 'ops', transport: { type: 'http', url: `${remote.mcp}/other`, headers: [] } })
    expect(credentials.get(MCP_SIGN_IN, 'ops')).toBeNull()
    expect(store.list()).toMatchObject([{ name: 'ops' }])
    expect(store.list()[0]).not.toHaveProperty('signedIn')
    await signIn()
    await store.signOut('devops')
    expect(store.list()[0]).not.toHaveProperty('signedIn')
    await signIn()
    await store.remove('devops')
    expect(credentials.get(MCP_SIGN_IN, 'devops')).toBeNull()
    expect(() => store.signInState('devops')).toThrow()
  })
})

describe('the parts of a sign-in', () => {
  const auth = { authorization: 'https://sso.example.com/authorize', token: 'https://sso.example.com/token', clientId: 'c', clientSecret: null, resource: 'https://mcp.example.com/mcp', scope: null, access: 'acc-1', refresh: 'ref-1', expires: 10 }

  it('reads what a refusal says, and nothing into an empty one', () => {
    expect(refusalChallenge('Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp", scope="a b"')).toEqual({ metadata: 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp', scope: 'a b' })
    expect(refusalChallenge('Bearer')).toEqual({ metadata: null, scope: null })
    expect(refusalChallenge(null)).toEqual({ metadata: null, scope: null })
  })

  it('keeps a sign-in as it was read, and reads nothing into a damaged one', () => {
    expect(readAuth(signInPayload(auth))).toEqual(auth)
    expect(readAuth({ access: 'a' })).toBeNull()
    expect(readAuth({ access: 'a', grant: '{' })).toBeNull()
    expect(readAuth(null)).toBeNull()
  })

  it('waits at a loopback address for the page, and stops waiting when told to', async () => {
    const listener = await listenForCode()
    expect(listener.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    const other = await fetch(listener.redirectUri.replace('/callback', '/elsewhere'))
    expect(other.status).toBe(404)
    await listener.close()
    expect(await listener.returned).toEqual({ code: null, state: null })
  })

  it('takes a token renewed elsewhere before spending the refresh token again, and nothing once it is refused', async () => {
    const kept = new CredentialStore(path.join(dir, 'kept.json'))
    await kept.load()
    const record = (payload: Record<string, string>) => ({ kind: MCP_SIGN_IN, payload, account: null, updatedAt: 1 })
    await kept.set(MCP_SIGN_IN, 'devops', record(signInPayload(auth)))
    const load = async () => kept
    const fetchImpl: typeof fetch = async (_url, init) => new Response(JSON.stringify(new URLSearchParams(String(init?.body)).get('grant_type') === 'refresh_token' ? { error: 'invalid_grant' } : {}), { status: 400 })
    // Another process already renewed it.
    await kept.set(MCP_SIGN_IN, 'devops', record({ ...signInPayload(auth), access: 'acc-9' }))
    expect(await renewSignIn(load, 'devops', 'acc-1', 1, fetchImpl)).toMatchObject({ access: 'acc-9' })
    // The same token still refused, and the refresh token refused with it.
    expect(await renewSignIn(load, 'devops', 'acc-9', 1, fetchImpl)).toBeNull()
    expect(await renewSignIn(load, 'gone', 'acc-1', 1, fetchImpl)).toBeNull()
  })

  it('takes what another process stored when the refresh token it was about to use was spent there first', async () => {
    const kept = new CredentialStore(path.join(dir, 'raced.json'))
    await kept.load()
    await kept.set(MCP_SIGN_IN, 'devops', { kind: MCP_SIGN_IN, payload: signInPayload(auth), account: null, updatedAt: 1 })
    const fetchImpl: typeof fetch = async () => {
      // The server refuses the refresh token because the other process has just used it, and has stored the new tokens.
      await kept.set(MCP_SIGN_IN, 'devops', { kind: MCP_SIGN_IN, payload: { ...signInPayload(auth), access: 'acc-7' }, account: null, updatedAt: 2 })
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
    }
    expect(await renewSignIn(async () => kept, 'devops', 'acc-1', 1, fetchImpl)).toMatchObject({ access: 'acc-7' })
  })

  it('rejects non-https and private/loopback oauth endpoints for remote MCP servers', async () => {
    const remoteResource = new URL('https://mcp.example.com/mcp')
    for (const bad of ['http://auth.example.com/token', 'https://127.0.0.1/token', 'https://169.254.169.254/latest', 'https://localhost/register', 'file:///etc/passwd']) {
      await expect(assertSafeOAuthUrl(bad, remoteResource, false)).rejects.toThrow()
    }
    await expect(assertSafeOAuthUrl('https://auth.example.com/token', remoteResource, false)).resolves.toBeInstanceOf(URL)
  })
})
