import { hostZones } from './network-zone'
import { Rejection } from './rejection'

const MAX_REDIRECTS = 5

function refuse(why: string): Rejection {
  return new Rejection('mcp-sign-in-unsupported', why)
}

// An address a remote MCP server's sign-in names. The user chose the server, not where it sends them: it may lead no nearer to
// this computer than the server itself is, so one on the internet names nothing on the user's network, and one on that network
// names nothing on this computer. A company's own server keeps its own sign-in, over plain http too.
export async function signInAddress(raw: string, resource: string): Promise<URL> {
  if (!URL.canParse(raw)) throw refuse('这个服务器的登录服务给出的地址无效')
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw refuse('这个服务器的登录服务给出的地址不是 http(s)')
  if (url.username || url.password) throw refuse('这个服务器的登录服务给出的地址带有用户名或密码')
  const server = new URL(resource)
  // Its farthest address: a hostile server could list a near one beside its own.
  const from = await hostZones(server.hostname)
  if (from.length > 0 && from.every((zone) => zone === 'self')) return url
  const remote = from.length === 0 || from.includes('public')
  // Over https the certificate has to match the name, so a name that moves after this check still reaches nothing else.
  if (remote && url.protocol === 'http:' && !(server.protocol === 'http:' && server.hostname === url.hostname)) throw refuse(`这个服务器的登录地址 ${url.host} 没有使用 https`)
  if (url.hostname === server.hostname) return url
  const to = await hostZones(url.hostname)
  if (to.includes('self')) throw refuse(`这个服务器的登录地址 ${url.host} 指向这台电脑自己`)
  if (remote && to.includes('network')) throw refuse(`这个服务器在公网，登录地址 ${url.host} 却在内网`)
  return url
}

// A request of the sign-in, following redirects as fetch does, each only to an address the sign-in may name.
export async function signInFetch(address: string, init: RequestInit, resource: string, fetchImpl: typeof fetch): Promise<Response> {
  let url = address
  let request = init
  for (let hops = 0; ; hops++) {
    const response = await fetchImpl(url, { ...request, redirect: 'manual' })
    const location = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get('location') : null
    if (location === null) return response
    void response.body?.cancel().catch(() => {})
    if (hops >= MAX_REDIRECTS) throw refuse('这个服务器的登录服务跳转次数太多')
    if (!URL.canParse(location, url)) throw refuse('这个服务器的登录服务给出的地址无效')
    url = (await signInAddress(new URL(location, url).href, resource)).href
    // Only 307 and 308 send the body on.
    if (response.status < 307 && request.method === 'POST') request = { headers: { accept: 'application/json' }, signal: request.signal }
  }
}
