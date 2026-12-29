import { describe, expect, it } from 'vitest'
// The window.open and shell WebView policies the ArkTS page applies; kept in plain TypeScript so it runs here.
import { externalUrlAllowed, nativeProxyPermission, shellWebLoadAllowed } from '../../entry/src/main/ets/host/ExternalLink'

describe('externalUrlAllowed', () => {
  it('lets a web page or a note reach the browser-like app that owns it', () => {
    expect(externalUrlAllowed('https://github.com/antumi/pr/1')).toBe(true)
    expect(externalUrlAllowed('http://127.0.0.1:5173/')).toBe(true)
    expect(externalUrlAllowed('obsidian://open?vault=notes&file=plan')).toBe(true)
  })

  it('refuses a scheme that could run code or reach a local file', () => {
    expect(externalUrlAllowed('javascript:alert(1)')).toBe(false)
    expect(externalUrlAllowed('file:///home/me/.ssh/id_rsa')).toBe(false)
    expect(externalUrlAllowed('mailto:someone@example.com')).toBe(false)
  })
})

describe('shellWebLoadAllowed & nativeProxyPermission', () => {
  const origin = 'http://127.0.0.1:43210'

  it('allows only the shell origin, about:blank, and preview subframes', () => {
    expect(shellWebLoadAllowed('about:blank', origin, true)).toBe(true)
    expect(shellWebLoadAllowed(origin, origin, true)).toBe(true)
    expect(shellWebLoadAllowed(`${origin}/index.html`, origin, true)).toBe(true)
    expect(shellWebLoadAllowed('antumi-preview://local/tmp/a.html', origin, false)).toBe(true)
    expect(shellWebLoadAllowed('antumi-preview://local/tmp/a.html', origin, true)).toBe(false)
    expect(shellWebLoadAllowed('http://127.0.0.1:43210.evil.test/', origin, true)).toBe(false)
    expect(shellWebLoadAllowed('https://evil.example/', origin, false)).toBe(false)
    expect(shellWebLoadAllowed('file:///etc/passwd', origin, true)).toBe(false)
  })

  it('scopes the ArkWeb javaScriptProxy permission to the exact loopback port', () => {
    expect(JSON.parse(nativeProxyPermission(43210))).toEqual({
      javascriptProxyPermission: {
        urlPermissionList: [{ scheme: 'http', host: '127.0.0.1', port: '43210', path: '' }]
      }
    })
  })
})
