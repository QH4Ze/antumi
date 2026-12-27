import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginAuthorAvatars } from './plugin-author-avatars'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const IMAGE = `data:image/png;base64,${PNG.toString('base64')}`
const PICTURE = 'https://avatars.githubusercontent.com/u/1?s=64&v=4'
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })

describe('the pictures of the market\'s authors', () => {
  let root: string
  let authors: string[]
  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'antumi-author-avatars-')); authors = ['Acme', 'other'] })
  afterEach(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); await rm(root, { recursive: true, force: true }) })

  const start = () => new PluginAuthorAvatars(root, () => authors)
  const serve = (picture: () => Response = () => new Response(PNG), page: () => Response = () => redirect(PICTURE)) => {
    const fetch = vi.fn(async (url: string, _init: RequestInit) => url.startsWith('https://github.com/') ? page() : picture())
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('asks GitHub once for an author, however often shown, and not again after a restart', async () => {
    const fetch = serve()
    const avatars = start()
    expect(await Promise.all([avatars.avatar('Acme'), avatars.avatar('acme'), avatars.avatar('Acme')])).toEqual([IMAGE, IMAGE, IMAGE])
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://github.com/acme.png?size=64', PICTURE])
    expect(fetch.mock.calls.map(([, init]) => init.redirect)).toEqual(['manual', 'error'])
    for (const [, init] of fetch.mock.calls) expect([...new Headers(init.headers).keys()]).toEqual(['user-agent'])
    expect(await start().avatar('Acme')).toBe(IMAGE)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('asks about nobody the market does not list', async () => {
    const fetch = serve()
    expect(await start().avatar('stranger')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['a redirect to another site', undefined, () => redirect('https://example.com/a.png'), 1],
    ['a redirect to the picture host over http', undefined, () => redirect('http://avatars.githubusercontent.com/u/1'), 1],
    ['an account that is gone', undefined, () => new Response('', { status: 404 }), 1],
    ['something other than a picture', () => new Response('<svg onload="x"/>', { headers: { 'content-type': 'image/png' } }), undefined, 2],
    ['a picture too large to keep', () => new Response(Buffer.concat([PNG, Buffer.alloc(65 * 1024)])), undefined, 2]
  ])('has none for %s, and does not ask again at once', async (_, picture, page, requests) => {
    const fetch = serve(picture, page)
    const avatars = start()
    expect(await avatars.avatar('Acme')).toBeNull()
    expect(await avatars.avatar('Acme')).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(requests)
  })

  it('keeps an old picture while GitHub cannot be reached, and tries again later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    serve()
    const avatars = start()
    await avatars.avatar('Acme')
    vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60_000)
    const offline = vi.fn(async () => { throw new TypeError('fetch failed') })
    vi.stubGlobal('fetch', offline)
    expect(await avatars.avatar('Acme')).toBe(IMAGE)
    expect(await avatars.avatar('Acme')).toBe(IMAGE)
    expect(offline).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 6 * 60_000)
    const back = serve()
    expect(await avatars.avatar('Acme')).toBe(IMAGE)
    expect(back).toHaveBeenCalledTimes(2)
  })

  it('drops the picture of an author no longer listed', async () => {
    serve()
    const avatars = start()
    await avatars.avatar('Acme')
    authors = ['other']
    await avatars.avatar('other')
    expect(Object.keys(JSON.parse(await readFile(path.join(root, '.market-avatars.json'), 'utf8')))).toEqual(['other'])
  })
})
