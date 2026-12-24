import { randomUUID } from 'node:crypto'
import {
  MAX_PLUGIN_PAGE_OWNER_BYTES, PLUGIN_PAGE_SCHEME, pluginPagePolicy, pluginPageType, readPluginPageFiles, validPluginPagePath,
  type PluginPageBundle, type PluginPageFiles
} from '@antumi/protocol'

const SOURCE = `${PLUGIN_PAGE_SCHEME}:`
const HEADERS = { 'content-security-policy': pluginPagePolicy(SOURCE), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }

type Bundle = PluginPageBundle<Buffer> & { owner: number }

// A plugin page's files, held in memory for the renderer that registered them: core may be on
// another machine, so nothing here is read from disk.
export class PluginPageBundles {
  private readonly bundles = new Map<string, Bundle>()

  create(owner: number, page: PluginPageFiles): string {
    const { files, bytes, policy } = readPluginPageFiles(page, (base64) => Buffer.from(base64, 'base64'))
    if (this.ownerBytes(owner) + bytes > MAX_PLUGIN_PAGE_OWNER_BYTES) throw new Error('Plugin pages are too large')
    const id = randomUUID()
    this.bundles.set(id, { owner, files, bytes, policy })
    return `${PLUGIN_PAGE_SCHEME}://${id}/${page.entry.split('/').map(encodeURIComponent).join('/')}`
  }

  remove(owner: number, url: string): void {
    const id = idOf(url)
    if (id && this.bundles.get(id)?.owner === owner) this.bundles.delete(id)
  }

  removeOwner(owner: number): void {
    for (const [id, bundle] of this.bundles) if (bundle.owner === owner) this.bundles.delete(id)
  }

  serve(request: Request): Response {
    const id = request.method === 'GET' ? idOf(request.url) : null
    const bundle = id ? this.bundles.get(id) : undefined
    const path = bundle ? filePath(request.url) : null
    const body = path ? bundle?.files.get(path) : undefined
    const type = path ? pluginPageType(path) : null
    return bundle && body && type ? new Response(new Uint8Array(body), { headers: { ...HEADERS, 'content-type': type, 'content-security-policy': bundle.policy(SOURCE) } }) : new Response('not found', { status: 404, headers: HEADERS })
  }

  private ownerBytes(owner: number): number {
    let sum = 0
    for (const bundle of this.bundles.values()) if (bundle.owner === owner) sum += bundle.bytes
    return sum
  }
}

function idOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === `${PLUGIN_PAGE_SCHEME}:` ? parsed.host : null
  } catch { return null }
}

function filePath(url: string): string | null {
  try {
    const path = decodeURIComponent(new URL(url).pathname.slice(1))
    return validPluginPagePath(path) ? path : null
  } catch { return null }
}
