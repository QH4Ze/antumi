import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { downloadFile, downloadPackage, fetchPinned, matchesPin, unpackPackage } from './component-download'

type Entry = { name: string; content?: string; type?: string; mode?: number; prefix?: string }

function tar(entries: Entry[]): Buffer {
  const blocks: Buffer[] = []
  for (const { name, content = '', type = '0', mode = 0o644, prefix = '' } of entries) {
    const size = Buffer.byteLength(content)
    const header = Buffer.alloc(512)
    header.write(name, 0)
    header.write(`${mode.toString(8).padStart(7, '0')}\0`, 100)
    header.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
    header.write(type, 156)
    header.write('ustar\0', 257)
    header.write(prefix, 345)
    blocks.push(header, Buffer.from(content), Buffer.alloc((512 - (size % 512)) % 512))
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)])
}

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
const integrity = (data: Uint8Array | string) => `sha512-${createHash('sha512').update(data).digest('base64')}`

describe('what a platform needs, fetched', () => {
  const dirs: string[] = []
  const servers: Server[] = []
  const tempDir = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-component-'))
    dirs.push(dir)
    return dir
  }
  const serve = async (listener: RequestListener) => {
    const server = createServer(listener)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  }
  afterEach(() => {
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
    servers.splice(0).forEach((server) => { server.closeAllConnections(); server.close() })
  })

  it('checks both kinds of hash', () => {
    expect(matchesPin(Buffer.from('a'), { sha256: sha256('a').toUpperCase() })).toBe(true)
    expect(matchesPin(Buffer.from('a'), { sha256: sha256('b') })).toBe(false)
    expect(matchesPin(Buffer.from('a'), { integrity: integrity('a') })).toBe(true)
    expect(matchesPin(Buffer.from('a'), { integrity: integrity('b') })).toBe(false)
    expect(matchesPin(Buffer.from('a'), { integrity: `sha1-${createHash('sha1').update('a').digest('base64')}` })).toBe(false)
  })

  it('goes on to the next address after one that fails or sends something else', async () => {
    const url = await serve((request, response) => {
      if (request.url === '/gone') response.writeHead(404).end()
      else response.end(request.url === '/other' ? 'something else' : 'the file')
    })
    const target = path.join(tempDir(), 'sub', 'server.jar')
    const received: number[] = []
    await downloadFile(target, { urls: [`${url}/gone`, `${url}/other`, `${url}/good`], pin: { sha256: sha256('the file') }, progress: (bytes) => received.push(bytes) })
    expect(readFileSync(target, 'utf8')).toBe('the file')
    expect(received.at(-1)).toBe(8)
    expect(readdirSync(path.dirname(target))).toEqual(['server.jar'])
  })

  it('keeps nothing that does not match, and says of each address why', async () => {
    const url = await serve((request, response) => (request.url === '/gone' ? response.writeHead(404).end() : response.end('tampered')))
    const dir = tempDir()
    await expect(downloadFile(path.join(dir, 'x'), { urls: [`${url}/gone`, `${url}/x`], pin: { sha256: sha256('the file') } }))
      .rejects.toThrow(/HTTP 404; .*does not match/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('stops when told to, without trying the next address', async () => {
    let asked = 0
    const url = await serve((_request, response) => {
      asked += 1
      response.write('part')
    })
    const abort = new AbortController()
    const fetching = fetchPinned({ urls: [`${url}/1`, `${url}/2`], pin: { sha256: sha256('x') }, signal: abort.signal, progress: () => abort.abort(new Error('stopped')) })
    await expect(fetching).rejects.toThrow('stopped')
    expect(asked).toBe(1)
  })

  it('gives up on an address that went quiet, or sends too much', async () => {
    const url = await serve((request, response) => {
      if (request.url === '/quiet') response.write('part')
      else response.end('x'.repeat(100))
    })
    await expect(fetchPinned({ urls: [`${url}/quiet`], pin: { sha256: sha256('x') }, idleMs: 50 })).rejects.toThrow('no answer')
    await expect(fetchPinned({ urls: [`${url}/big`], pin: { sha256: sha256('x'.repeat(100)) }, maxBytes: 50 })).rejects.toThrow('larger')
  })

  it('unpacks a whole package, long paths and executables included', async () => {
    const long = `package/${'deep/'.repeat(30)}file.js`
    const record = ` path=${long}\n`
    const pax = `${record.length + 3}${record}`
    const archive = gzipSync(tar([
      { name: 'package/', type: '5' },
      { name: 'package/package.json', content: '{}' },
      { name: 'package/bin/tool', content: '#!/bin/sh', mode: 0o755 },
      { name: 'dist/index.js', prefix: 'package', content: 'ok' },
      { name: 'PaxHeader/x', type: 'x', content: pax },
      { name: 'package/short', content: 'long' }
    ]))
    const url = await serve((_request, response) => response.end(archive))
    const dir = path.join(tempDir(), 'serve-1.0.0')
    await downloadPackage(dir, { urls: [`${url}/p.tgz`], pin: { integrity: integrity(archive) } })
    expect(readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe('{}')
    expect(readFileSync(path.join(dir, 'dist/index.js'), 'utf8')).toBe('ok')
    expect(readFileSync(path.join(dir, `${'deep/'.repeat(30)}file.js`), 'utf8')).toBe('long')
    if (process.platform !== 'win32') {
      expect(statSync(path.join(dir, 'bin/tool')).mode & 0o111).toBe(0o111)
      expect(statSync(path.join(dir, 'package.json')).mode & 0o111).toBe(0)
    }
    expect(readdirSync(path.dirname(dir))).toEqual(['serve-1.0.0'])
    // Already there: nothing is fetched again.
    await downloadPackage(dir, { urls: [], pin: { integrity: 'none' } })
  })

  it.each([
    ['out of its folder', { name: 'package/../../evil', content: 'x' }],
    ['at the root', { name: '/etc/evil', content: 'x' }],
    ['with a Windows path', { name: 'package/..\\evil', content: 'x' }],
    ['onto a drive', { name: 'package/C:evil', content: 'x' }],
    ['through a symlink', { name: 'package/link', type: '2' }],
    ['through a hard link', { name: 'package/link', type: '1' }],
    ['as a device', { name: 'package/null', type: '3' }]
  ])('refuses a package that writes %s', async (_what, entry) => {
    const dir = path.join(tempDir(), 'package')
    await expect(unpackPackage(gzipSync(tar([{ name: 'package/ok', content: 'x' }, entry])), dir)).rejects.toThrow()
    expect(existsSync(dir)).toBe(false)
    expect(readdirSync(path.dirname(dir))).toEqual([])
  })

  it('refuses an archive cut short', async () => {
    const archive = tar([{ name: 'package/a', content: 'x'.repeat(2000) }])
    await expect(unpackPackage(gzipSync(archive.subarray(0, 1024)), path.join(tempDir(), 'p'))).rejects.toThrow('ends early')
  })
})
