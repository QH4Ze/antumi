import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findGrantServer, refreshTokens, registerClient } from './mcp-oauth'
import { signInAddress, signInFetch } from './mcp-oauth-address'

// Names resolve as the test says, and to nothing otherwise.
const { names } = vi.hoisted(() => ({ names: new Map<string, string[]>() }))
vi.mock('node:dns', async (original) => {
  const dns = await original<typeof import('node:dns')>()
  return {
    ...dns,
    promises: { ...dns.promises, lookup: async (host: string) => {
      const found = names.get(host)
      if (!found) throw Object.assign(new Error(`ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
      return found.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    } }
  }
})

beforeEach(() => {
  names.clear()
  for (const [name, addresses] of Object.entries({
    'mcp.example': ['8.8.8.8'], 'sso.example': ['8.8.4.4', '2606:4700:4700::1111'], 'fake.example': ['198.18.0.7'], 'nat64.example': ['64:ff9b::808:808'],
    'mcp.corp': ['10.1.2.3'], 'sso.corp': ['10.1.2.4'], 'nas.tail.ts.net': ['100.101.1.1'], 'trap.example': ['8.8.8.8', '127.0.0.1'], 'inside.example': ['127.0.0.1']
  })) names.set(name, addresses)
})

const taken = (address: string, resource: string) => signInAddress(address, resource).then(() => true, () => false)

describe('where a sign-in may lead', () => {
  it('keeps a server on the internet out of the user\'s network and this computer', async () => {
    for (const bad of ['https://127.0.0.1/t', 'https://localhost/t', 'https://a.localhost/t', 'https://localhost./t', 'https://[::1]/t', 'https://[::ffff:127.0.0.1]/t', 'https://169.254.169.254/latest', 'https://192.168.1.1/t', 'https://sso.corp/t', 'https://nas.tail.ts.net/t', 'https://inside.example/t', 'https://trap.example/t', 'http://sso.example/t', 'file:///etc/passwd', 'https://user:pass@sso.example/t', 'nonsense']) {
      expect(await taken(bad, 'https://mcp.example/mcp'), bad).toBe(false)
    }
    for (const good of ['https://sso.example/t', 'https://mcp.example/t', 'https://fake.example/t', 'https://nat64.example/t', 'https://only-the-proxy-knows.example/t']) {
      expect(await taken(good, 'https://mcp.example/mcp'), good).toBe(true)
    }
  })

  it('lets a server on the user\'s network name its own sign-in, over http too, but not this computer', async () => {
    for (const server of ['http://192.168.1.10:8080/mcp', 'https://mcp.corp/mcp', 'http://nas.tail.ts.net/mcp']) {
      for (const good of ['http://192.168.1.10:8080/t', 'http://sso.corp/t', 'https://sso.corp/t', 'https://sso.example/t']) expect(await taken(good, server), `${server} ${good}`).toBe(true)
      for (const bad of ['http://127.0.0.1:8080/t', 'http://169.254.169.254/latest', 'https://inside.example/t']) expect(await taken(bad, server), `${server} ${bad}`).toBe(false)
    }
  })

  it('leaves a server on this computer free, and is not talked into it by a server listing a near address', async () => {
    expect(await taken('http://127.0.0.1:9000/t', 'http://localhost:3000/mcp')).toBe(true)
    expect(await taken('http://sso.corp/t', 'http://127.0.0.1:3000/mcp')).toBe(true)
    expect(await taken('https://127.0.0.1/t', 'https://trap.example/mcp')).toBe(false)
  })

  it('keeps a plain http server on its own host', async () => {
    expect(await taken('http://mcp.example:9000/t', 'http://mcp.example/mcp')).toBe(true)
    expect(await taken('http://sso.example/t', 'http://mcp.example/mcp')).toBe(false)
  })
})

describe('the requests of a sign-in', () => {
  // Answers by address; anything else is a request that must not go out.
  const site = (pages: Record<string, () => Response>) => {
    const asked: string[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      asked.push(`${init?.method ?? 'GET'} ${String(input)}${init?.body ? ` ${String(init.body)}` : ''}`)
      return pages[String(input)]?.() ?? new Response(null, { status: 404 })
    }
    return { asked, fetchImpl }
  }
  const to = (location: string, status = 307) => () => new Response(null, { status, headers: { location } })

  it('follows a redirect with its body, and none to where the sign-in may not lead', async () => {
    const server = 'https://mcp.example/mcp'
    const { asked, fetchImpl } = site({ [server]: to('/mcp/'), 'https://mcp.example/mcp/': () => new Response(null, { status: 401 }), 'https://mcp.example/trap': to('https://127.0.0.1/hook'), 'https://mcp.example/loop': to('/loop'), 'https://mcp.example/moved': to('/mcp/', 302) })
    expect((await signInFetch(server, { method: 'POST', body: '{}' }, server, fetchImpl)).status).toBe(401)
    expect(asked).toEqual(['POST https://mcp.example/mcp {}', 'POST https://mcp.example/mcp/ {}'])
    expect((await signInFetch('https://mcp.example/moved', { method: 'POST', body: '{}' }, server, fetchImpl)).status).toBe(401)
    expect(asked.at(-1)).toBe('GET https://mcp.example/mcp/')
    await expect(signInFetch('https://mcp.example/trap', {}, server, fetchImpl)).rejects.toThrow(/这台电脑/)
    expect(asked.at(-1)).toBe('GET https://mcp.example/trap')
    await expect(signInFetch('https://mcp.example/loop', {}, server, fetchImpl)).rejects.toThrow(/次数太多/)
  })

  const publish = (origin: string, more: Record<string, string> = {}) => () => Response.json({ issuer: origin, authorization_endpoint: `${origin}/a`, token_endpoint: `${origin}/t`, registration_endpoint: `${origin}/r`, ...more })

  it('finds the sign-in of a company server, and refuses each address a hostile one could name', async () => {
    const corp = site({ 'http://mcp.corp/.well-known/oauth-authorization-server': publish('http://mcp.corp') })
    expect(await findGrantServer('http://mcp.corp/mcp', null, corp.fetchImpl)).toMatchObject({ token: 'http://mcp.corp/t' })

    const server = 'https://mcp.example/mcp'
    const near = 'https://192.168.1.1'
    const none = site({})
    await expect(findGrantServer(server, `Bearer resource_metadata="${near}/x"`, none.fetchImpl)).rejects.toThrow(/内网/)
    expect(none.asked).toEqual([])
    const issuer = site({ 'https://mcp.example/.well-known/oauth-protected-resource': () => Response.json({ authorization_servers: [near] }) })
    await expect(findGrantServer(server, null, issuer.fetchImpl)).rejects.toThrow(/内网/)
    for (const endpoint of ['authorization_endpoint', 'token_endpoint']) {
      const named = site({ 'https://mcp.example/.well-known/oauth-authorization-server': publish('https://mcp.example', { [endpoint]: `${near}/x` }) })
      await expect(findGrantServer(server, null, named.fetchImpl), endpoint).rejects.toThrow(/内网/)
    }
    await expect(registerClient(`${near}/r`, 'http://127.0.0.1:1/callback', false, server, none.fetchImpl)).rejects.toThrow(/内网/)
    expect([...issuer.asked, ...none.asked].filter((each) => each.includes('192.168'))).toEqual([])
  })

  it('still renews a sign-in kept from before these rules', async () => {
    const auth = { authorization: 'http://sso.corp/a', token: 'http://sso.corp/t', clientId: 'c', clientSecret: null, resource: 'https://mcp.example/mcp', scope: null, access: 'acc-1', refresh: 'ref-1', expires: 10 }
    const { fetchImpl } = site({ 'http://sso.corp/t': () => Response.json({ access_token: 'acc-2' }) })
    expect(await refreshTokens(auth, 1, fetchImpl)).toMatchObject({ access: 'acc-2', refresh: 'ref-1' })
  })
})
