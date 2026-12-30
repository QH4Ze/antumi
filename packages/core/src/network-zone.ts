import { promises as dns } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { publicNetworkAddress } from './public-network-address'

// How far from this computer an address is: itself and its link (cloud metadata is there), the networks it is on, or the internet.
export type NetworkZone = 'self' | 'network' | 'public'

const own = new BlockList()
for (const [ip, bits] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 3]] as const) own.addSubnet(ip, bits)
for (const [ip, bits] of [['::', 127], ['fe80::', 10], ['ff00::', 8]] as const) own.addSubnet(ip, bits, 'ipv6')

export function addressZone(address: string): NetworkZone {
  if (own.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')) return 'self'
  return publicNetworkAddress(address) ? 'public' : 'network'
}

// The zone a URL's host names by itself; null for a name to look up.
export function literalZone(hostname: string): NetworkZone | null {
  const host = bareHost(hostname)
  if (host === 'localhost' || host.endsWith('.localhost')) return 'self'
  return isIP(host) ? addressZone(host) : null
}

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

// The zones a URL's host leads to; none for a name only a proxy can look up. A name answered with 198.18.0.0/15 (a proxy in
// fake-IP mode) or 64:ff9b::/96 (NAT64) says nothing of where it leads, and counts as the internet.
export async function hostZones(hostname: string): Promise<NetworkZone[]> {
  const literal = literalZone(hostname)
  if (literal) return [literal]
  const found = await dns.lookup(bareHost(hostname), { all: true }).catch(() => [])
  return found.map(({ address }) => /^(198\.1[89]\.|64:ff9b::)/.test(address) ? 'public' : addressZone(address))
}
