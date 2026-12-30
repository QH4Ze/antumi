import { describe, expect, it } from 'vitest'
import { MOBILE_METHODS, MOBILE_NOTIFICATIONS, mobileMayCall } from './mobile-access'
import { CORE_FEATURES, isRpcMethod, rpcSchemas } from './rpc'
import { decodeWebScanLink, encodeWebScanLink, WebFrameRequest, webMayCall, webMayHear, WebOrigin, webSignInCode, webSignInUrl } from './web-access'

const methods = Object.keys(rpcSchemas).filter(isRpcMethod)

describe('what a signed-in browser may call', () => {
  it('refuses every method about who can reach this computer but those listed', () => {
    const remote = methods.filter((method) => /^(?:web|mobile|wechatRemote)\./.test(method))
    expect(remote).toEqual(expect.arrayContaining(['web.beginSignIn', 'web.setEnabled', 'web.provideFiles', 'mobile.beginPairing', 'mobile.confirmPairing', 'mobile.status', 'wechatRemote.beginPairing']))
    expect(remote.filter(webMayCall).sort()).toEqual(['mobile.draftCompletions', 'mobile.projectFolders', 'web.revoke', 'web.status'])
  })

  it('lets it do what the desktop does otherwise', () => {
    for (const method of methods) if (!/^(?:web|mobile|wechatRemote)\./.test(method)) expect(webMayCall(method), method).toBe(true)
  })

  it('withholds what carries a pairing code', () => {
    expect(webMayHear('mobile.changed')).toBe(false)
    expect(webMayHear('wechatRemote.changed')).toBe(false)
    expect(webMayHear('web.changed')).toBe(true)
    expect(webMayHear('conversations.changed')).toBe(true)
  })

  it('is no phone\'s business, but for letting a waiting browser in', () => {
    expect(Object.keys(MOBILE_METHODS).filter((method) => method.startsWith('web.'))).toEqual(['web.scanRequest', 'web.answerScan'])
    expect(mobileMayCall('web.answerScan', 'operate')).toBe(true)
    expect(mobileMayCall('web.answerScan', 'view')).toBe(false)
    expect([...MOBILE_NOTIFICATIONS].filter((name) => name.startsWith('web.'))).toEqual([])
    expect(CORE_FEATURES).toContain('web-access')
  })
})

describe('web addresses', () => {
  it('takes https origins, and http at a local network IP alone', () => {
    expect(WebOrigin.parse(' https://Antumi.Example.com/ ')).toBe('https://antumi.example.com')
    expect(WebOrigin.parse('https://a.ts.net:8443')).toBe('https://a.ts.net:8443')
    for (const lan of ['http://10.205.7.231:7840', 'http://192.168.1.3:7840', 'http://172.31.0.2:7840', 'http://100.64.0.1:7840']) expect(WebOrigin.parse(`${lan}/`)).toBe(lan)
    for (const bad of ['http://a.example', 'http://8.8.8.8:7840', 'http://172.32.0.1:7840', 'http://100.128.0.1', 'http://10.evil.example', 'http://10.0.0.1.evil.example', 'http://10.0.0.1/path', 'http://[fd00::1]:7840', 'ftp://10.0.0.1', 'https://a.example/path', 'https://u:p@a.example', 'https://a.example/?q', 'a.example', '']) expect(WebOrigin.safeParse(bad).success, bad).toBe(false)
  })

  it('carries the sign-in code in the fragment', () => {
    const url = webSignInUrl('http://localhost:7840', 'a+b/c')
    expect(new URL(url).search).toBe('')
    expect(webSignInCode(new URL(url).hash)).toBe('a+b/c')
    expect(webSignInCode('#sign-in=')).toBeNull()
    expect(webSignInCode('#sign-in=%')).toBeNull()
    expect(webSignInCode('#other')).toBeNull()
  })

  it('names the computer and the waiting page in a QR code', () => {
    const link = encodeWebScanLink({ computer: 'c0ffee', code: '01234567' })
    expect(decodeWebScanLink(` ${link}\n`)).toEqual({ computer: 'c0ffee', code: '01234567' })
    for (const other of ['antumi://web?c=c0ffee&code=123', 'antumi://pair?p=x', `${link}&x=1`, 'https://example.com']) expect(decodeWebScanLink(other), other).toBeNull()
  })

  it('tells a plugin page\'s files from the page that asks', () => {
    const pageId = '11111111-1111-4111-8111-111111111111'
    expect(WebFrameRequest.safeParse({ kind: 'plugin', pageId, page: { version: '1.0.0', entry: 'index.html', files: [{ path: 'index.html', base64: '' }] } }).success).toBe(true)
    expect(WebFrameRequest.safeParse({ kind: 'document', pageId: 'mine', document: '' }).success).toBe(false)
  })
})
