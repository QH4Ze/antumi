import { lookup, promises as dns } from 'node:dns'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Agent, fetch } from 'undici'
import { networkFailure } from './network-failure'
import { currentProxyFor } from './system-proxy'

const PUSH_TIMEOUT_MS = 10_000
const REFUSED = '推送地址指向这台电脑自己'

// Addresses only this computer reaches: itself, and its link's, cloud metadata included. The user's
// own network stays allowed, plain http too: a push server at home or on a tailnet is one a paired
// phone reaches by itself. 198.18.0.0/15 is allowed too: a proxy in fake-IP mode answers names with it.
const refused = new BlockList()
for (const [ip, bits] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 3]] as const) refused.addSubnet(ip, bits)
for (const [ip, bits] of [['::', 127], ['fe80::', 10], ['ff00::', 8]] as const) refused.addSubnet(ip, bits, 'ipv6')

function reachable(address: string): boolean {
  return !refused.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')
}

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
