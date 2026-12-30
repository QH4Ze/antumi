import { createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WebAccessStatus } from '@antumi/protocol'
import { ThisBrowser, WebAccessPanel, webStateText } from './WebAccessSettings'
import { renderToStaticMarkup } from '../test-host'

const status: WebAccessStatus = {
  enabled: true, port: 7840, state: 'running', error: null, origins: ['https://antumi.example.com'],
  devices: [
    { id: 'one', name: 'Chrome · macOS', signedInAt: 0, lastSeenAt: 0, online: true },
    { id: 'two', name: 'Firefox · Linux', signedInAt: 0, lastSeenAt: 0, online: false }
  ]
}

afterEach(() => vi.unstubAllGlobals())

it('says plainly what a signed-in browser may do, before and after it is on', () => {
  for (const enabled of [false, true]) {
    const html = renderToStaticMarkup(createElement(WebAccessPanel, { status: { ...status, enabled }, onStatus: () => {} }))
    expect(html).toContain('包括打开终端')
    expect(html.includes('Firefox · Linux')).toBe(enabled)
  }
})

it('opens to the local network only where core can', () => {
  const html = (lanProxy?: boolean) => renderToStaticMarkup(createElement(WebAccessPanel, { status: { ...status, ...(lanProxy === undefined ? {} : { lanProxy }) }, onStatus: () => {} }))
  expect(html()).not.toContain('允许局域网内连接')
  expect(html(false)).toContain('允许局域网内连接')
})

it('keeps warning of a plain http address, and says when it is not reachable yet', () => {
  const html = (origins: string[], lanProxy: boolean) => renderToStaticMarkup(createElement(WebAccessPanel, { status: { ...status, origins, lanProxy }, onStatus: () => {} }))
  expect(html(['https://a.example'], true)).not.toContain('http:// 不加密')
  expect(html(['http://10.0.0.2:7840'], true)).toContain('http:// 不加密')
  expect(html(['http://10.0.0.2:7840'], true)).not.toContain('还要打开')
  expect(html(['http://10.0.0.2:7840'], false)).toContain('还要打开')
})

it('says which phone let a browser in', () => {
  const [one, two] = status.devices
  const html = renderToStaticMarkup(createElement(WebAccessPanel, { status: { ...status, devices: [{ ...one!, approvedBy: 'Pixel 9' }, two!] }, onStatus: () => {} }))
  expect(html.match(/由 [^<]* 同意/g)).toEqual(['由 Pixel 9 同意'])
})

it('tells each state apart', () => {
  expect(webStateText(status, false)).toContain('7840')
  expect(webStateText({ ...status, state: 'failed', error: 'port-in-use' }, false)).toContain('7840')
  expect(webStateText({ ...status, state: 'failed', error: 'spawn failed' }, false)).toContain('spawn failed')
  expect(webStateText({ ...status, state: 'missing-files' }, true)).not.toBe(webStateText({ ...status, state: 'missing-files' }, false))
})

it('shows a browser its own sign-in and no one else\'s', () => {
  vi.stubGlobal('window', { antumi: { web: { deviceId: () => 'two', notificationAccess: () => 'undecided' } } })
  const html = renderToStaticMarkup(createElement(ThisBrowser, { status }))
  expect(html).toContain('Firefox · Linux')
  expect(html).not.toContain('Chrome · macOS')
  expect(html).toContain('退出登录')
  expect(html).toContain('允许通知')
})
