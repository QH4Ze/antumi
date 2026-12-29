import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { Debugger, WebContents } from 'electron'
import { WebSocketServer, WebSocket } from 'ws'

export type TabProxy = {
  // The WebSocket address Playwright connects to (connectOverCDP). The token in its path is known
  // only to this process: no HTTP route gives it out.
  endpoint: string
  close(): void
}

type TabContents = Pick<WebContents, 'id' | 'getTitle' | 'getURL' | 'getUserAgent'> & { debugger: Pick<Debugger, 'isAttached' | 'attach' | 'detach' | 'sendCommand' | 'on' | 'off'> }
type Frame = { id?: number; method?: string; params?: unknown; sessionId?: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Chromium applies Emulation.setDeviceMetricsOverride's scale to CDP pointer coordinates too,
// so Playwright's CSS-space coordinates need scaling down to match the shrunk view.
export function scaleCdpInputParams(method: string, params: unknown, scale: number): unknown {
  if (!(scale > 0 && scale < 1) || !isRecord(params)) return params
  if (method === 'Input.dispatchMouseEvent' || method === 'Input.dispatchDragEvent') {
    if (typeof params.x === 'number' && typeof params.y === 'number') {
      return { ...params, x: params.x * scale, y: params.y * scale }
    }
    return params
  }
  if (method === 'Input.dispatchTouchEvent' && Array.isArray(params.touchPoints)) {
    return {
      ...params,
      touchPoints: params.touchPoints.map((point) =>
        isRecord(point) && typeof point.x === 'number' && typeof point.y === 'number'
          ? { ...point, x: point.x * scale, y: point.y * scale }
          : point
      )
    }
  }
  return params
}

// A CDP endpoint for one tab: Playwright sees a browser holding exactly that page, so it can
// drive the tab with its own protocol while the app's windows and other tabs stay out of reach.
// Browser-level methods are answered here; page-level ones go to the tab's debugger, child
// sessions (a cross-site frame) included. The app itself opens no debugging port.
export async function startTabProxy(webContents: TabContents, inputScale: () => number = () => 1): Promise<TabProxy> {
  const debug = webContents.debugger
  if (!debug.isAttached()) debug.attach('1.3')
  // Playwright takes a page's target to be its main frame, so the id must be Chromium's own.
  const real = await debug.sendCommand('Target.getTargetInfo')
  const targetId: string = real.targetInfo.targetId
  const rootSession = `antumi-tab-${webContents.id}`
  const token = randomBytes(32).toString('hex')
  const expectedPath = `/devtools/browser/${token}`
  const expectedPathBytes = Buffer.from(expectedPath, 'utf8')
  let client: WebSocket | null = null
  const send = (frame: unknown) => {
    if (client?.readyState === WebSocket.OPEN) client.send(JSON.stringify(frame))
  }
  const targetInfo = () => ({
    targetId,
    type: 'page',
    title: webContents.getTitle(),
    url: webContents.getURL(),
    attached: true,
    canAccessOpener: false,
    browserContextId: 'antumi'
  })
  const onMessage = (_event: unknown, method: string, params: unknown, sessionId?: string) => {
    send({ method, params, sessionId: sessionId || rootSession })
  }
  debug.on('message', onMessage)

  const browserLevel = (id: number, method: string): void => {
    switch (method) {
      case 'Browser.getVersion':
        send({ id, result: { protocolVersion: '1.3', product: `Chrome/${process.versions.chrome}`, revision: '', userAgent: webContents.getUserAgent(), jsVersion: process.versions.v8 } })
        return
      case 'Target.setAutoAttach':
        send({ id, result: {} })
        send({ method: 'Target.attachedToTarget', params: { sessionId: rootSession, targetInfo: targetInfo(), waitingForDebugger: false } })
        return
      case 'Target.getBrowserContexts':
        send({ id, result: { browserContextIds: [] } })
        return
      case 'Target.getTargets':
        send({ id, result: { targetInfos: [targetInfo()] } })
        return
      case 'Target.getTargetInfo':
        send({ id, result: { targetInfo: targetInfo() } })
        return
      case 'Browser.setDownloadBehavior':
      case 'Target.setDiscoverTargets':
      case 'Browser.close':
        send({ id, result: {} })
        return
      default:
        send({ id, error: { code: -32601, message: `${method} is not available on a Antumi tab` } })
    }
  }

  // No /json/version, which would hand the token to whoever asks: another user of this machine, or
  // a page that points a name of its own at 127.0.0.1.
  const server: Server = createServer((_request, response) => {
    response.statusCode = 404
    response.end()
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request, socket, head) => {
    const active = client !== null && client.readyState !== WebSocket.CLOSED
    const pathBytes = Buffer.from(request.url ?? '', 'utf8')
    const pathMatch = pathBytes.length === expectedPathBytes.length && timingSafeEqual(pathBytes, expectedPathBytes)
    // Playwright sends no Origin; a page always does, and names its own site as the Host.
    // Never displace an already-connected Playwright client.
    if (active || !pathMatch || request.headers.origin !== undefined || request.headers.host !== `127.0.0.1:${addressOf(server).port}`) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      client = ws
      ws.on('message', (data) => {
        let frame: Frame
        try {
          frame = JSON.parse(data.toString())
        } catch {
          return
        }
        const { id, method, params, sessionId } = frame
        if (id === undefined || !method) return
        if (!sessionId) {
          browserLevel(id, method)
          return
        }
        const forwarded = sessionId === rootSession ? scaleCdpInputParams(method, params ?? {}, inputScale()) : (params ?? {})
        debug.sendCommand(method, forwarded, sessionId === rootSession ? undefined : sessionId).then(
          (result) => send({ id, sessionId, result }),
          (error: unknown) => send({ id, sessionId, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } })
        )
      })
      ws.on('close', () => {
        if (client === ws) client = null
      })
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  let closed = false
  return {
    endpoint: `ws://127.0.0.1:${addressOf(server).port}/devtools/browser/${token}`,
    close: () => {
      if (closed) return
      closed = true
      debug.off('message', onMessage)
      client?.close()
      wss.close()
      server.close()
      try {
        if (debug.isAttached()) debug.detach()
      } catch {
        // The page is already gone.
      }
    }
  }
}

function addressOf(server: Server): { port: number } {
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('tab proxy has no port')
  return address
}
