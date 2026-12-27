// Reads a tar archive held in memory: 512-byte headers, each followed by its file padded to 512.

export type TarEntry = {
  path: string
  type: 'file' | 'directory' | 'link' | 'other'
  executable: boolean
  data: Uint8Array
}

const BLOCK = 512

// Longer paths than a header holds come in an entry before it: pax records, or GNU's.
function paxPath(data: Uint8Array): string | null {
  const text = Buffer.from(data)
  let path: string | null = null
  let offset = 0
  while (offset < text.length) {
    const space = text.indexOf(0x20, offset)
    if (space < 0) break
    const length = Number(text.toString('latin1', offset, space))
    if (!Number.isInteger(length) || length <= space - offset) break
    const record = text.toString('utf8', space + 1, offset + length - 1)
    if (record.startsWith('path=')) path = record.slice(5)
    offset += length
  }
  return path
}

export function* tarEntries(archive: Uint8Array): Generator<TarEntry> {
  const text = (start: number, length: number) => Buffer.from(archive.subarray(start, start + length)).toString('utf8').replace(/\0.*$/s, '')
  const octal = (start: number, length: number) => {
    const digits = text(start, length).trim()
    if (!/^[0-7]*$/.test(digits)) throw new Error('unreadable tar header')
    return parseInt(digits || '0', 8)
  }
  let offset = 0
  let longPath: string | null = null
  while (offset + BLOCK <= archive.length) {
    const name = text(offset, 100)
    if (!name) return
    const size = octal(offset + 124, 12)
    const start = offset + BLOCK
    if (start + size > archive.length) throw new Error('tar archive ends early')
    const data = archive.subarray(start, start + size)
    const kind = String.fromCharCode(archive[offset + 156] ?? 0)
    const header = offset
    offset = start + Math.ceil(size / BLOCK) * BLOCK
    if (kind === 'x') {
      longPath = paxPath(data) ?? longPath
      continue
    }
    if (kind === 'L') {
      longPath = Buffer.from(data).toString('utf8').replace(/\0.*$/s, '')
      continue
    }
    if (kind === 'g') continue
    // GNU's own headers say "ustar  " and keep other things there.
    const prefix = text(header + 257, 6) === 'ustar' && archive[header + 262] === 0 ? text(header + 345, 155) : ''
    const path = longPath ?? (prefix ? `${prefix}/${name}` : name)
    longPath = null
    yield {
      path: path.replace(/^(?:\.\/)+/, ''),
      type: kind === '0' || kind === '\0' ? 'file' : kind === '5' ? 'directory' : kind === '1' || kind === '2' ? 'link' : 'other',
      executable: (octal(header + 100, 8) & 0o111) !== 0,
      data
    }
  }
}

export function tarEntry(archive: Uint8Array, wanted: string): Uint8Array | null {
  for (const entry of tarEntries(archive)) {
    if (entry.type === 'file' && entry.path === wanted) return entry.data.slice()
  }
  return null
}
