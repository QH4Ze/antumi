import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { tarEntries } from '../tar-archive'

// Fetches what a platform needs from where its authors publish it (docs/DEVICES.md). The version and
// hash are fixed in code, so it matters not which address answers: what does not match is not kept.

export type Pin =
  // Hex.
  | { sha256: string }
  // As package registries publish it: sha512-<base64>.
  | { integrity: string }

export type PinnedDownload = {
  // Tried in turn.
  urls: readonly string[]
  pin: Pin
  maxBytes?: number
  // Bytes of the address being read, so it starts over with the next one.
  progress?: (received: number) => void
  signal?: AbortSignal
  fetch?: typeof fetch
  // An address that sends nothing for this long is given up.
  idleMs?: number
}

const MAX_BYTES = 256 * 1024 * 1024
const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024
const IDLE_MS = 30_000

export function matchesPin(data: Uint8Array, pin: Pin): boolean {
  if ('sha256' in pin) return createHash('sha256').update(data).digest('hex') === pin.sha256.toLowerCase()
  const expected = /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(pin.integrity)?.[1]
  return expected !== undefined && createHash('sha512').update(data).digest('base64') === expected
}

async function read(url: string, download: PinnedDownload): Promise<Uint8Array> {
  const idle = new AbortController()
  const idleMs = download.idleMs ?? IDLE_MS
  const giveUp = () => idle.abort(new Error('no answer'))
  let timer = setTimeout(giveUp, idleMs)
  try {
    const signal = download.signal ? AbortSignal.any([download.signal, idle.signal]) : idle.signal
    const response = await (download.fetch ?? fetch)(url, { signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const chunks: Uint8Array[] = []
    let received = 0
    for await (const chunk of response.body ?? []) {
      clearTimeout(timer)
      timer = setTimeout(giveUp, idleMs)
      received += chunk.length
      if (received > (download.maxBytes ?? MAX_BYTES)) throw new Error('larger than it should be')
      chunks.push(chunk)
      download.progress?.(received)
    }
    return Buffer.concat(chunks)
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchPinned(download: PinnedDownload): Promise<Uint8Array> {
  const failures: string[] = []
  for (const url of download.urls) {
    download.signal?.throwIfAborted()
    try {
      const data = await read(url, download)
      if (matchesPin(data, download.pin)) return data
      failures.push(`${new URL(url).host}: does not match its known hash`)
    } catch (error) {
      download.signal?.throwIfAborted()
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : ''
      failures.push(`${new URL(url).host}: ${error instanceof Error ? error.message : String(error)}${cause}`)
    }
  }
  throw new Error(failures.join('; ') || 'nowhere to download it from')
}

// Puts one file at `target`, written aside and moved in, so a half-written one is never used.
export async function downloadFile(target: string, download: PinnedDownload): Promise<void> {
  const data = await fetchPinned(download)
  await mkdir(path.dirname(target), { recursive: true })
  const aside = await mkdtemp(`${target}.partial-`)
  try {
    const file = path.join(aside, 'file')
    await writeFile(file, data)
    await rename(file, target)
  } finally {
    await rm(aside, { recursive: true, force: true })
  }
}

// Where an entry goes under the package's folder, without the archive's own top folder; null for
// that folder itself. Throws for one that would land anywhere else.
function placed(entry: string): string | null {
  const parts = entry.split('/').filter((part) => part !== '' && part !== '.')
  if (entry.startsWith('/') || parts.some((part) => part === '..' || /[\\:\0]/.test(part))) throw new Error(`unsafe path in the package: ${entry}`)
  return parts.length > 1 ? path.join(...parts.slice(1)) : null
}

// Unpacks a registry package (.tgz) into `dir`, which must not be there yet. No script of it runs.
export async function unpackPackage(archive: Uint8Array, dir: string): Promise<void> {
  const unpacked = await promisify(gunzip)(archive, { maxOutputLength: MAX_UNPACKED_BYTES })
  await mkdir(path.dirname(dir), { recursive: true })
  const aside = await mkdtemp(`${dir}.partial-`)
  try {
    for (const entry of tarEntries(unpacked)) {
      if (entry.type === 'link' || entry.type === 'other') throw new Error(`the package holds something other than files: ${entry.path}`)
      const relative = placed(entry.path)
      if (!relative) continue
      const target = path.join(aside, relative)
      if (entry.type === 'directory') {
        await mkdir(target, { recursive: true })
        continue
      }
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, entry.data)
      if (entry.executable) await chmod(target, 0o755)
    }
    await chmod(aside, 0o755)
    await rename(aside, dir)
  } finally {
    await rm(aside, { recursive: true, force: true })
  }
}

// The folder is there only once all of the package is in it.
export async function downloadPackage(dir: string, download: PinnedDownload): Promise<void> {
  if (await stat(dir).then((info) => info.isDirectory(), () => false)) return
  await unpackPackage(await fetchPinned(download), dir)
}
