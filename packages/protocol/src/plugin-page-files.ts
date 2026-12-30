import { MAX_PLUGIN_PAGE_BYTES, type PluginPageFiles } from './plugin'

// How a plugin page's files are checked and served, by Electron main and by the web gateway alike.

export const MAX_PLUGIN_PAGE_OWNER_BYTES = 32 * 1024 * 1024
export const MAX_PLUGIN_PAGE_FILES = 256

const TYPES: ReadonlyMap<string, string> = new Map(Object.entries({
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', txt: 'text/plain; charset=utf-8'
}))

// Null for a type no page is served.
export function pluginPageType(path: string): string | null {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase()
  return (extension && TYPES.get(extension)) ?? null
}

// A plugin page runs its own files and nothing else: no inline script, since a page shows HTML from
// the web (a forum's posts), which must stay inert even where the page's own sanitizer misses. It
// fetches nothing; its backend is reached through the bridge. Pictures and media may come from the
// web, or be made here from what the backend read (data:, blob:). The frame is sandboxed without an
// origin, so its files are named by where they come from, not 'self'.
export const pluginPagePolicy = (source: string) => [
  "default-src 'none'", `script-src ${source}`, `style-src ${source} 'unsafe-inline'`, `img-src ${source} https: data: blob:`,
  `media-src ${source} https: data: blob:`, "connect-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"
].join('; ')

// A file viewer's frame: handed the user's file, so nothing it holds may leave with it. Its own files
// and what it makes of them (blob:, data:), and workers from its own scripts; no address elsewhere,
// not even a picture's.
export const pluginViewerPolicy = (source: string) => [
  "default-src 'none'", `script-src ${source}`, `style-src ${source} 'unsafe-inline'`, `img-src ${source} data: blob:`,
  `font-src ${source} data: blob:`, `media-src ${source} data: blob:`, 'worker-src blob:', "connect-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"
].join('; ')

// Relative, with / between non-empty names, and never stepping out: a name is looked up as it is,
// so only what the bundle holds can be served under it.
export function validPluginPagePath(path: string): boolean {
  return !path.includes('\\') && !path.includes('\0') && path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

// policy: the one every file of it is served with, by where they come from.
export type PluginPageBundle<Body> = { files: ReadonlyMap<string, Body>; bytes: number; policy: (source: string) => string }

// The page's files by path, or an error naming what is wrong with them. `decode` reads base64.
export function readPluginPageFiles<Body extends { byteLength: number }>(page: PluginPageFiles, decode: (base64: string) => Body): PluginPageBundle<Body> {
  if (page.files.length > MAX_PLUGIN_PAGE_FILES) throw new Error('Plugin page has too many files')
  const files = new Map<string, Body>()
  let bytes = 0
  for (const file of page.files) {
    if (!validPluginPagePath(file.path) || files.has(file.path)) throw new Error('Invalid plugin page file path')
    if (file.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) throw new Error('Invalid plugin page file')
    const body = decode(file.base64)
    bytes += body.byteLength
    if (bytes > MAX_PLUGIN_PAGE_BYTES) throw new Error('Plugin page is too large')
    files.set(file.path, body)
  }
  if (!validPluginPagePath(page.entry) || !files.has(page.entry)) throw new Error('Plugin page has no entry')
  return { files, bytes, policy: page.viewer ? pluginViewerPolicy : pluginPagePolicy }
}
