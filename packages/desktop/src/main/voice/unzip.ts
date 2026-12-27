import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { open, type Entry, type ZipFile } from 'yauzl'

// Neither Linux's tar nor every Windows' reads a zip. yauzl refuses a name that would leave `to`.
export function unzip(file: string, to: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    open(file, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) { reject(error ?? new Error(`Cannot read ${path.basename(file)}`)); return }
      const fail = (cause: unknown) => { zip.close(); reject(cause) }
      zip.on('error', fail)
      zip.on('end', () => resolve())
      zip.on('entry', (entry) => { unpack(zip, entry, to, signal).then(() => zip.readEntry(), fail) })
      zip.readEntry()
    })
  })
}

async function unpack(zip: ZipFile, entry: Entry, to: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (entry.fileName.endsWith('/')) return
  const target = path.join(to, entry.fileName)
  await mkdir(path.dirname(target), { recursive: true })
  const content = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => { if (error || !stream) reject(error ?? new Error('Empty entry')); else resolve(stream) })
  })
  await pipeline(content, createWriteStream(target), { signal })
}
