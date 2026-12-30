import { WEB_ORIGINS_MAX, WebOrigin, webSignInUrl, type WebAccessStatus } from '@antumi/protocol'

// What 设置 → 网页访问 works out from the gateway's status (docs/WEB.md), apart from how it draws it.

export const localAddress = (port: number): string => `http://localhost:${port}`

// `tunnel`: reached on this computer only once the user forwards the port from the server.
export type SignInLink = { address: string; url: string; tunnel: boolean }

// Plain http, straight to this machine: only while it lets the local network in.
export const isHttp = (address: string): boolean => /^http:/i.test(address)

export function signInLinks(status: Pick<WebAccessStatus, 'port' | 'origins' | 'lanProxy'>, code: string, onServer: boolean): SignInLink[] {
  return [localAddress(status.port), ...status.origins.filter((origin) => status.lanProxy === true || !isHttp(origin))].map((address, index) => ({ address, url: webSignInUrl(address, code), tunnel: onServer && index === 0 }))
}

// Pasted into a shell, so a destination with anything but the usual characters is quoted.
export function tunnelCommand(port: number, host: string): string {
  const named = /^[\w@.:%+-]+$/.test(host) ? host : `'${host.replaceAll("'", `'\\''`)}'`
  return `ssh -N -L ${port}:127.0.0.1:${port} ${named}`
}

export type OriginsDraft = { origins: string[]; problem: { kind: 'invalid' | 'http' | 'http-outdated'; address: string } | { kind: 'too-many' } | null }

const hasPath = (address: string): boolean => /^https?:\/\/[^/?#]*[/?#]./i.test(address)

// `lanHttp`: this core takes http:// at a local network IP. Typed as one line: commas, spaces or 、 between them.
export function readOrigins(text: string, lanHttp: boolean): OriginsDraft {
  const origins: string[] = []
  for (const address of text.split(/[\s,，、]+/).filter(Boolean)) {
    const parsed = WebOrigin.safeParse(address)
    if (!parsed.success) return { origins, problem: { kind: isHttp(address) && !hasPath(address) ? 'http' : 'invalid', address } }
    if (!lanHttp && isHttp(parsed.data)) return { origins, problem: { kind: 'http-outdated', address } }
    if (!origins.includes(parsed.data)) origins.push(parsed.data)
  }
  return { origins, problem: origins.length > WEB_ORIGINS_MAX ? { kind: 'too-many' } : null }
}

// A link signs in one browser, once: a browser that was not there when it was made has used it.
export function linkUsed(before: readonly string[], status: Pick<WebAccessStatus, 'devices'>): boolean {
  return status.devices.some((device) => !before.includes(device.id))
}
