import { describe, expect, it } from 'vitest'
import { tarEntries, tarEntry } from './tar-archive'

function tar(files: Record<string, string>): Uint8Array {
  const blocks: Buffer[] = []
  for (const [name, content] of Object.entries(files)) {
    const header = Buffer.alloc(512)
    header.write(name, 0, 'utf8')
    header.write(Buffer.byteLength(content).toString(8).padStart(11, '0') + '\0', 124, 'utf8')
    header.write('0', 156, 'utf8')
    blocks.push(header, Buffer.from(content), Buffer.alloc((512 - (Buffer.byteLength(content) % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return Buffer.concat(blocks)
}

describe('a tar archive', () => {
  const archive = tar({ LICENSE: 'ISC', './wireproxy': 'program'.repeat(100) })

  it('gives one file out of it', () => {
    expect(Buffer.from(tarEntry(archive, 'wireproxy') ?? []).toString()).toBe('program'.repeat(100))
    expect(tarEntry(archive, 'wireproxy.exe')).toBeNull()
  })

  it('lists what is in it', () => {
    expect([...tarEntries(archive)].map(({ path, type }) => [path, type])).toEqual([['LICENSE', 'file'], ['wireproxy', 'file']])
  })
})
