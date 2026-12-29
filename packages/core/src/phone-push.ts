import { lookup, promises as dns } from 'node:dns'
import { isIP, type LookupFunction } from 'node:net'
import { Agent, fetch } from 'undici'
import { networkFailure } from './network-failure'
import { addressZone } from './network-zone'
import { currentProxyFor } from './system-proxy'

const PUSH_TIMEOUT_MS = 10_000
const REFUSED = '推送地址指向这台电脑自己'

// Refused is what only this computer reaches. The user's own network stays allowed, plain http too: a push server at home or on a
// tailnet is one a paired phone reaches by itself.
const reachable = (address: string) => addressZone(address) !== 'self'

// Whether a phone may register this endpoint. A name is checked when it is connected to.
export function phonePushAllowed(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false
  const host = new URL(endpoint).hostname.replace(/^\[|\]$/g, '')
  return host !== 'localhost' && (!isIP(host) || reachable(host))
}

const checkedLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, '')
    const allowed = found.filter(({ address }) => reachable(address))
    const [first] = allowed
    if (!first) return done(new Error(REFUSED), '')
    if (options.all) done(null, allowed)
    else done(null, first.address, first.family)
  })
}
const direct = new Agent({ connect: { lookup: checkedLookup } })

// The push service's HTTP status. Goes through the system's proxy as core's other requests do, and
// never follows a redirect, which could lead anywhere.
export async function postPhonePush(endpoint: string, headers: Record<string, string>, body: Uint8Array, proxyFor = currentProxyFor): Promise<number> {
  if (!phonePushAllowed(endpoint)) throw new Error(REFUSED)
  const url = new URL(endpoint)
  const proxied = proxyFor(endpoint) !== null
  // The proxy looks the name up itself. Over https the certificate still has to match the name; over
  // http nothing would stop a name that leads back here. One only the proxy can look up is its call.
  if (proxied && url.protocol === 'http:') {
    const found = await dns.lookup(url.hostname, { all: true }).catch(() => [])
    if (found.length && !found.some(({ address }) => reachable(address))) throw new Error(REFUSED)
  }
  try {
    const response = await fetch(url, {
      method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      ...(!proxied && { dispatcher: direct })
    })
    void response.body?.cancel().catch(() => {})
    return response.status
  } catch (error) {
    throw networkFailure(endpoint, error)
  }
}
