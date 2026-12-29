import { describe, expect, it } from 'vitest'
// The rules the ArkTS page applies; kept in plain TypeScript so they run here.
import { bridgePermission, pageMayLoad } from '../../entry/src/main/ets/host/PageAccess'

const ORIGIN = 'http://127.0.0.1:41234'

describe('pageMayLoad', () => {
  it('keeps the page on the origin of its host', () => {
    for (const url of [ORIGIN, `${ORIGIN}/`, `${ORIGIN}/index.html#settings`, 'about:blank']) {
      expect(pageMayLoad(url, true, ORIGIN)).toBe(true)
    }
    for (const url of ['https://example.com/', 'http://127.0.0.1:412345/', 'http://127.0.0.1:41234@example.com/', 'http://localhost:41234/', 'file:///etc/hosts', 'javascript:alert(1)']) {
      expect(pageMayLoad(url, true, ORIGIN)).toBe(false)
    }
  })

  it('lets a frame show a preview, and nothing outside', () => {
    expect(pageMayLoad('antumi-preview://local/home/me/a.html', false, ORIGIN)).toBe(true)
    expect(pageMayLoad('antumi-preview://ssh.x6d65/home/me/a.html', false, ORIGIN)).toBe(true)
    expect(pageMayLoad('antumi-preview://local/home/me/a.html', true, ORIGIN)).toBe(false)
    expect(pageMayLoad('antumi-preview://elsewhere/a.html', false, ORIGIN)).toBe(false)
    expect(pageMayLoad('https://example.com/?token=1', false, ORIGIN)).toBe(false)
  })

  it('takes no address as its own before the host is known', () => {
    expect(pageMayLoad('/', true, '')).toBe(false)
    expect(pageMayLoad('https://example.com/', true, '')).toBe(false)
  })
})

describe('bridgePermission', () => {
  it('names only the origin the page was loaded from', () => {
    expect(JSON.parse(bridgePermission(41234))).toEqual({
      javascriptProxyPermission: { urlPermissionList: [{ scheme: 'http', host: '127.0.0.1', port: '41234', path: '' }] }
    })
  })
})
