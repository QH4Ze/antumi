import http from 'node:http'
import net from 'node:net'
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { phonePushAllowed, postPhonePush } from './phone-push'
import { systemProxyDispatcher } from './system-proxy'

// Names resolve as the test says. 127.0.0.1 is refused, so what a push may reach stands on another
// address of this machine, and tests that need one are skipped where there is none.
const { names } = vi.hoisted(() => ({ names: new Map<string, string[]>() }))
vi.mock('node:dns', async (original) => {
  const dns = await original<typeof import('node:dns')>()
  const found = (host: string) => {
    const addresses = names.get(host)
    if (!addresses) throw Object.assign(new Error(`ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
    return addresses.map((address) => ({ address, family: net.isIP(address) }))
  }
  return {
    ...dns,
    lookup: (host: string, _options: unknown, done: (error: Error | null, found?: unknown) => void) => {
      try { done(null, found(host)) } catch (error) { done(error instanceof Error ? error : new Error(String(error))) }
    },
    promises: { ...dns.promises, lookup: async (host: string) => found(host) }
  }
})
const { networkInterfaces } = await import('node:os')
const own = Object.values(networkInterfaces()).flatMap((entries) => entries ?? [])
  .find((entry) => entry.family === 'IPv4' && phonePushAllowed(`http://${entry.address}/`))?.address

const servers: http.Server[] = []
afterEach(async () => {
  names.clear()
  await Promise.all(servers.splice(0).map((server) => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) }))
})

async function listen(host: string, status = 201, location?: string) {
  const hits: { url: string; body: string; ttl: string | undefined }[] = []
  const server = http.createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      hits.push({ url: request.url ?? '', body, ttl: request.headers.ttl?.toString() })
      response.writeHead(status, location ? { location } : {}).end('ok')
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, host, resolve))
  const address = server.address()
  return { port: typeof address === 'object' && address ? address.port : 0, hits, server }
}

const body = new TextEncoder().encode('sealed')
const noProxy = () => null

describe('which push addresses a phone may register', () => {
  it('refuses this computer and its link', () => {
    for (const url of ['http://127.0.0.1:8080/x', 'http://2130706433/', 'https://localhost/x', 'https://0.0.0.0/', 'https://169.254.169.254/latest', 'http://[::1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'nonsense']) {
      expect(phonePushAllowed(url), url).toBe(false)
    }
  })

  it('keeps public services and a push server on the user\'s own network, over http too', () => {
    for (const url of ['https://ntfy.sh/upAbc?up=1', 'http://192.168.1.10:8080/up', 'http://10.0.0.2/up', 'http://100.101.102.103/up', 'http://nas.tail1234.ts.net/up', 'https://198.18.0.7/up', 'https://[2606:4700::1111]/up', 'http://[fd7a:115c:a1e0::1]/up']) {
      expect(phonePushAllowed(url), url).toBe(true)
    }
  })
})

describe('sending a push', () => {
  it('sends nothing to a name that leads to this computer', async () => {
    const { port, hits } = await listen('127.0.0.1')
    names.set('rebind.example', ['127.0.0.1', '::1'])
    await expect(postPhonePush(`http://rebind.example:${port}/x`, {}, body, noProxy)).rejects.toThrow(/这台电脑/)
    await expect(postPhonePush(`http://127.0.0.1:${port}/x`, {}, body, noProxy)).rejects.toThrow(/这台电脑/)
    expect(hits).toEqual([])
  })

  it.skipIf(!own)('reaches a server on the user\'s network by the address that is allowed', async () => {
    const { port, hits } = await listen(own!)
    names.set('nas.home', ['127.0.0.1', own!])
    expect(await postPhonePush(`http://nas.home:${port}/up?up=1`, { TTL: '120' }, body, noProxy)).toBe(201)
    expect(hits).toEqual([{ url: '/up?up=1', body: 'sealed', ttl: '120' }])
  })

  it.skipIf(!own)('never follows a redirect', async () => {
    const inside = await listen('127.0.0.1')
    const { port } = await listen(own!, 307, `http://127.0.0.1:${inside.port}/hook`)
    expect(await postPhonePush(`http://${own}:${port}/up`, {}, body, noProxy)).toBe(307)
    expect(inside.hits).toEqual([])
  })

  it('goes through the system proxy, which may know names this computer cannot look up', async () => {
    const target = await listen('127.0.0.1')
    const tunnelled: string[] = []
    const proxy = await listen('127.0.0.1')
    proxy.server.on('connect', (request, socket) => {
      tunnelled.push(request.url ?? '')
      const upstream = net.connect(target.port, '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        upstream.pipe(socket)
        socket.pipe(upstream)
      })
      upstream.on('error', () => socket.destroy())
      socket.on('error', () => upstream.destroy())
    })
    const address = `http://127.0.0.1:${proxy.port}`
    const previous = getGlobalDispatcher()
    const dispatcher = systemProxyDispatcher(() => ({ http: address, https: address, bypass: [] }))
    setGlobalDispatcher(dispatcher)
    try {
      expect(await postPhonePush('http://push.example/up', {}, body, () => address)).toBe(201)
      expect(tunnelled).toEqual(['push.example:80'])
      names.set('rebind.example', ['127.0.0.1'])
      await expect(postPhonePush('http://rebind.example/up', {}, body, () => address)).rejects.toThrow(/这台电脑/)
      expect(tunnelled).toHaveLength(1)
    } finally {
      setGlobalDispatcher(previous)
      await dispatcher.destroy()
    }
  })
})
