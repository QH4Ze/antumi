import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, type ClientOptions } from 'ws'
import { scaleCdpInputParams, startTabProxy, type TabProxy } from './tab-cdp-proxy'

describe('scaleCdpInputParams', () => {
  it('scales mouse and drag coordinates without altering wheel deltas', () => {
    expect(scaleCdpInputParams('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1800, y: 900, button: 'left' }, 0.25))
      .toEqual({ type: 'mousePressed', x: 450, y: 225, button: 'left' })
    expect(scaleCdpInputParams('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 960, y: 540, deltaX: 0, deltaY: 400 }, 0.5))
      .toEqual({ type: 'mouseWheel', x: 480, y: 270, deltaX: 0, deltaY: 400 })
    expect(scaleCdpInputParams('Input.dispatchDragEvent', { type: 'dragOver', x: 800, y: 400 }, 0.5))
      .toEqual({ type: 'dragOver', x: 400, y: 200 })
  })

  it('scales touch points for Input.dispatchTouchEvent', () => {
    expect(scaleCdpInputParams('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 300, y: 600, id: 1 }, { x: 400, y: 800, id: 2 }]
    }, 0.5)).toEqual({
      type: 'touchStart',
      touchPoints: [{ x: 150, y: 300, id: 1 }, { x: 200, y: 400, id: 2 }]
    })
  })

  it('leaves non-input commands and unscaled or invalid scale factors untouched', () => {
    const mouse = { type: 'mouseMoved', x: 100, y: 200 }
    expect(scaleCdpInputParams('Input.dispatchMouseEvent', mouse, 1)).toBe(mouse)
    expect(scaleCdpInputParams('Input.dispatchMouseEvent', mouse, 0)).toBe(mouse)
    expect(scaleCdpInputParams('Input.dispatchMouseEvent', mouse, 1.5)).toBe(mouse)
    const capture = { format: 'jpeg', clip: { x: 100, y: 200, width: 50, height: 50 } }
    expect(scaleCdpInputParams('Page.captureScreenshot', capture, 0.25)).toBe(capture)
  })
})

describe('startTabProxy', () => {
  let proxy: TabProxy | null = null
  afterEach(() => { proxy?.close(); proxy = null })

  async function start(): Promise<TabProxy> {
    const tabDebugger = Object.assign(new EventEmitter(), {
      isAttached: () => true,
      attach: () => {},
      detach: () => {},
      sendCommand: async () => ({ targetInfo: { targetId: 'main' } })
    })
    proxy = await startTabProxy({ id: 7, debugger: tabDebugger, getTitle: () => '', getURL: () => 'about:blank', getUserAgent: () => 'test' })
    return proxy
  }
  const connects = (url: string, options: ClientOptions = {}) => new Promise<boolean>((resolve) => {
    const socket = new WebSocket(url, options)
    socket.once('open', () => { resolve(true); socket.close() })
    socket.once('error', () => resolve(false))
  })

  it('takes the address it gave out, and no other path', async () => {
    const { endpoint } = await start()
    expect(await connects(endpoint)).toBe(true)
    expect(await connects(new URL('/devtools/browser/guess', endpoint).href)).toBe(false)
  })

  it('refuses a page: one that sends its origin, or reaches it under a name of its own', async () => {
    const { endpoint } = await start()
    expect(await connects(endpoint, { origin: 'https://page.example' })).toBe(false)
    expect(await connects(endpoint, { headers: { host: `page.example:${new URL(endpoint).port}` } })).toBe(false)
  })

  it('tells nobody who asks over HTTP where to connect', async () => {
    const { endpoint } = await start()
    const { port, pathname } = new URL(endpoint)
    for (const path of ['/json/version', '/json/version/', '/json', '/']) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`)
      expect(response.status).toBe(404)
      expect(await response.text()).not.toContain(pathname.split('/').pop())
    }
  })

  it('refuses a second connection while one is active without displacing the existing client', async () => {
    const { endpoint } = await start()
    const first = new WebSocket(endpoint)
    await new Promise<void>((resolve, reject) => {
      first.once('open', () => resolve())
      first.once('error', reject)
    })
    try {
      expect(await connects(endpoint)).toBe(false)
      expect(first.readyState).toBe(WebSocket.OPEN)
    } finally {
      await new Promise<void>((resolve) => {
        first.once('close', () => resolve())
        first.close()
      })
    }
    expect(await connects(endpoint)).toBe(true)
  })
})
