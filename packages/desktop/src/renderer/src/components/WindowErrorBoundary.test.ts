import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserWindow, screen } from 'electron'
import type { PetDragEvent, PetOverlayRequest, PetWindowConfig } from '../../../shared/desktop-pet'
import type { PetDisplay } from '../../../main/desktop-pet-placement'
import type { PopupDisplay } from '../../../main/popup-placement'
import { renderToStaticMarkup } from '../test-host'

const electronMock = vi.hoisted(() => {
  const screenApi: Record<string, unknown> = {}
  return { screenApi }
})

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  return {
    screen: electronMock.screenApi,
    BrowserWindow: class extends Emitter {
      webContents = Object.assign(new Emitter(), { send: vi.fn(), isDestroyed: vi.fn(() => false) })
      visible = false
      destroyed = false
      bounds = { x: 0, y: 0, width: 100, height: 100 }
      isDestroyed = vi.fn(() => this.destroyed)
      isVisible = vi.fn(() => this.visible)
      setAlwaysOnTop = vi.fn()
      setVisibleOnAllWorkspaces = vi.fn()
      setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => { this.bounds = next })
      getBounds = () => this.bounds
      setIgnoreMouseEvents = vi.fn()
      showInactive = vi.fn(() => { this.visible = true })
      hide = vi.fn(() => { this.visible = false })
      destroy = vi.fn(() => { this.destroyed = true; this.emit('closed') })
    }
  }
})

const bridge = vi.hoisted(() => ({
  petGeometryListeners: new Set<() => void>(),
  popupGeometryListeners: new Set<() => void>(),
  popupWantedListeners: new Set<(wanted: boolean) => void>(),
  dragDesktopPet: vi.fn<(event: PetDragEvent) => void>(),
  setDesktopPetInteractive: vi.fn<(interactive: boolean) => void>(),
  layoutDesktopPetOverlay: vi.fn<(overlay: PetOverlayRequest) => void>(),
  setRequestPopupInteractive: vi.fn<(interactive: boolean) => void>(),
  layoutRequestPopup: vi.fn<(visible: boolean, height: number) => void>()
}))

vi.mock('../desktop-bridge', () => ({
  dragDesktopPet: bridge.dragDesktopPet,
  setDesktopPetInteractive: bridge.setDesktopPetInteractive,
  layoutDesktopPetOverlay: bridge.layoutDesktopPetOverlay,
  setRequestPopupInteractive: bridge.setRequestPopupInteractive,
  layoutRequestPopup: bridge.layoutRequestPopup,
  onDesktopPetGeometry: (listener: () => void) => {
    bridge.petGeometryListeners.add(listener)
    return () => bridge.petGeometryListeners.delete(listener)
  },
  onRequestPopupGeometry: (listener: () => void) => {
    bridge.popupGeometryListeners.add(listener)
    return () => bridge.popupGeometryListeners.delete(listener)
  },
  onRequestPopupWanted: (listener: (wanted: boolean) => void) => {
    bridge.popupWantedListeners.add(listener)
    return () => bridge.popupWantedListeners.delete(listener)
  }
}))

import { DesktopPetWindow } from '../../../main/desktop-pet'
import { RequestPopup } from '../../../main/request-popup'
import {
  WindowErrorBoundary,
  createCrashWindowController,
  currentCrashWindowKind,
  dismissCrashWindow
} from './WindowErrorBoundary'

let loadListeners: Set<() => void>
let closeWindow: ReturnType<typeof vi.fn>
let reload: ReturnType<typeof vi.fn>
let dataset: Record<string, string>
let platformDescriptor: PropertyDescriptor | undefined

beforeEach(() => {
  platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  loadListeners = new Set()
  closeWindow = vi.fn()
  reload = vi.fn()
  vi.stubGlobal('location', { reload })
  dataset = {}
  bridge.petGeometryListeners.clear()
  bridge.popupGeometryListeners.clear()
  bridge.popupWantedListeners.clear()
  bridge.dragDesktopPet.mockReset()
  bridge.setDesktopPetInteractive.mockReset()
  bridge.layoutDesktopPetOverlay.mockReset()
  bridge.setRequestPopupInteractive.mockReset()
  bridge.layoutRequestPopup.mockReset()
  vi.stubGlobal('window', {
    addEventListener: (event: string, listener: () => void) => { if (event === 'load') loadListeners.add(listener) },
    removeEventListener: (event: string, listener: () => void) => { if (event === 'load') loadListeners.delete(listener) },
    close: closeWindow
  })
  vi.stubGlobal('document', { documentElement: { dataset } })
})

afterEach(() => {
  if (platformDescriptor) Object.defineProperty(process, 'platform', platformDescriptor)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('WindowErrorBoundary 悬浮窗交互恢复与关闭', () => {
  it('按根节点 data-window 识别当前窗口类型', () => {
    expect(currentCrashWindowKind()).toBe('default')
    dataset.window = 'desktop-pet'
    expect(currentCrashWindowKind()).toBe('desktop-pet')
    dataset.window = 'request-popup'
    expect(currentCrashWindowKind()).toBe('request-popup')
  })

  it('桌宠窗口崩溃时先结束残留拖拽再展开悬浮区域，并在几何更新或 load 后保持可点击', () => {
    const controller = createCrashWindowController('desktop-pet')
    expect(bridge.dragDesktopPet).toHaveBeenCalledExactlyOnceWith({ phase: 'end', screenX: 0, screenY: 0 })
    expect(bridge.layoutDesktopPetOverlay).toHaveBeenCalledExactlyOnceWith({ kind: 'speech', width: 284, height: 180, peekExpanded: true })
    expect(bridge.setDesktopPetInteractive).toHaveBeenCalledExactlyOnceWith(true)

    // 模拟主进程在 did-finish-load 中重置穿透并下发几何信息
    for (const listener of bridge.petGeometryListeners) listener()
    expect(bridge.setDesktopPetInteractive).toHaveBeenCalledTimes(2)
    expect(bridge.layoutDesktopPetOverlay).toHaveBeenCalledTimes(1)

    for (const listener of loadListeners) listener()
    expect(bridge.setDesktopPetInteractive).toHaveBeenCalledTimes(3)
    expect(bridge.layoutDesktopPetOverlay).toHaveBeenCalledTimes(2)

    controller.stop()
    expect(bridge.petGeometryListeners.size).toBe(0)
    expect(loadListeners.size).toBe(0)
  })

  it('结合真实 DesktopPetWindow：拖拽期间崩溃也能结束拖拽并把窗口展开到完整尺寸', () => {
    const primary: PetDisplay = { id: 1, bounds: { x: 0, y: 0, width: 1200, height: 900 }, workArea: { x: 0, y: 24, width: 1200, height: 836 } }
    const config: PetWindowConfig = { mode: 'desktop', size: 60, rememberPosition: true, savedPosition: null, edgeSnap: false, miniEdge: null }
    const win = new BrowserWindow()
    const displays = new EventEmitter()
    const screenApi = {
      getAllDisplays: vi.fn(() => [primary]),
      getPrimaryDisplay: () => primary,
      getCursorScreenPoint: vi.fn(() => ({ x: 900, y: 700 })),
      on: displays.on.bind(displays),
      off: displays.off.bind(displays)
    }
    const pet = new DesktopPetWindow({
      create: () => win,
      screenApi,
      platformSupported: true,
      onPositionSaved: vi.fn(),
      onMiniChanged: vi.fn()
    })

    // 用待投递队列模拟主进程 webContents.send 到渲染进程的异步跨进程 IPC
    const pendingIpc: Array<() => void> = []
    const flushIpc = () => {
      while (pendingIpc.length > 0) pendingIpc.shift()?.()
    }
    vi.mocked(win.webContents.send).mockImplementation((channel: string) => {
      if (channel === 'antumi:desktop-pet-geometry') {
        pendingIpc.push(() => {
          for (const listener of bridge.petGeometryListeners) listener()
        })
      }
    })
    bridge.dragDesktopPet.mockImplementation((event) => pet.handleDrag(event))
    bridge.layoutDesktopPetOverlay.mockImplementation((overlay) => pet.setOverlay(overlay))
    bridge.setDesktopPetInteractive.mockImplementation((interactive) => pet.setInteractive(interactive))

    pet.syncConfig(config)
    win.webContents.emit('did-finish-load')
    flushIpc()
    pet.handleDrag({ phase: 'start', screenX: 0, screenY: 0 })
    const duringDrag = win.getBounds()
    expect(duringDrag.width).toBeLessThan(200)

    const controller = createCrashWindowController('desktop-pet')
    flushIpc()
    const expanded = win.getBounds()
    expect(expanded.width).toBeGreaterThanOrEqual(284)
    expect(expanded.height).toBeGreaterThanOrEqual(180)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })

    // 即使随后再次触发 did-finish-load，几何 IPC 到达渲染进程后仍应恢复可点击
    win.webContents.emit('did-finish-load')
    flushIpc()
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })

    controller.stop()
    pet.destroy()
  })

  it('结合真实 RequestPopup（macOS 常驻灵动岛）：关闭后迟到的 load 不再重新弹起弹窗', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const notched: PopupDisplay = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 32, width: 1512, height: 950 }, internal: true }
    const win = new BrowserWindow()
    const displays = new EventEmitter()
    Object.assign(screen, {
      getAllDisplays: vi.fn(() => [notched]),
      getPrimaryDisplay: () => notched,
      getDisplayNearestPoint: vi.fn(() => notched),
      getCursorScreenPoint: vi.fn(() => ({ x: 700, y: 500 })),
      on: displays.on.bind(displays),
      off: displays.off.bind(displays)
    })
    const popup = new RequestPopup(() => win)

    vi.mocked(win.webContents.send).mockImplementation((channel: string) => {
      if (channel === 'antumi:request-popup-geometry') {
        for (const listener of bridge.popupGeometryListeners) listener()
      }
    })
    bridge.layoutRequestPopup.mockImplementation((visible, height) => popup.layout(visible, height))
    bridge.setRequestPopupInteractive.mockImplementation((interactive) => popup.setInteractive(interactive))

    popup.setMode('always')
    const controller = createCrashWindowController('request-popup')
    expect(win.isVisible()).toBe(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true })

    // 在 load 到达前点击关闭，应立即隐藏
    controller.dismiss()
    expect(win.isVisible()).toBe(false)

    // 迟到的 load 与主进程 did-finish-load 都不应重新显示弹窗
    for (const listener of loadListeners) listener()
    controller.enableInteraction()
    expect(win.isVisible()).toBe(false)

    controller.stop()
    popup.destroy()
  })

  it('关闭后来了新请求会重新加载弹窗，仍开着时只恢复错误提示，不反复重载', () => {
    const controller = createCrashWindowController('request-popup')
    const want = (wanted: boolean) => { for (const listener of bridge.popupWantedListeners) listener(wanted) }
    bridge.layoutRequestPopup.mockClear()

    want(true)
    expect(bridge.layoutRequestPopup).toHaveBeenCalledExactlyOnceWith(true, 200)
    expect(reload).not.toHaveBeenCalled()

    controller.dismiss()
    want(false)
    expect(reload).not.toHaveBeenCalled()
    want(true)
    expect(reload).toHaveBeenCalledOnce()

    controller.stop()
    expect(bridge.popupWantedListeners.size).toBe(0)
  })

  it('顶部请求弹窗处于隐藏请求模式时，错误恢复不会强行显示它', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const display: PopupDisplay = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, internal: true }
    const win = new BrowserWindow()
    const displays = new EventEmitter()
    Object.assign(screen, {
      getAllDisplays: vi.fn(() => [display]),
      getPrimaryDisplay: () => display,
      getDisplayNearestPoint: vi.fn(() => display),
      getCursorScreenPoint: vi.fn(() => ({ x: 500, y: 500 })),
      on: displays.on.bind(displays),
      off: displays.off.bind(displays)
    })
    const popup = new RequestPopup(() => win)
    bridge.layoutRequestPopup.mockImplementation((visible, height) => popup.layout(visible, height))
    bridge.setRequestPopupInteractive.mockImplementation((interactive) => popup.setInteractive(interactive))

    popup.want(true)
    popup.want(false)
    const controller = createCrashWindowController('request-popup')
    expect(win.isVisible()).toBe(false)

    controller.stop()
    popup.destroy()
  })

  it('普通窗口无需调用悬浮窗交互接口，componentDidCatch 会输出错误日志', () => {
    const controller = createCrashWindowController('default')
    expect(bridge.dragDesktopPet).not.toHaveBeenCalled()
    expect(bridge.setDesktopPetInteractive).not.toHaveBeenCalled()
    expect(bridge.setRequestPopupInteractive).not.toHaveBeenCalled()
    controller.stop()

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const boundary = new WindowErrorBoundary({ children: null })
    const err = new Error('render failed')
    expect(WindowErrorBoundary.getDerivedStateFromError(err)).toEqual({ error: 'render failed' })
    boundary.componentDidCatch(err, { componentStack: '\n    in DesktopPetWindow' })
    expect(errorSpy).toHaveBeenCalledWith('[WindowErrorBoundary]', err, '\n    in DesktopPetWindow')
  })

  it('按悬浮窗类型执行关闭或隐藏动作', () => {
    dismissCrashWindow('desktop-pet')
    expect(closeWindow).toHaveBeenCalledOnce()
    dismissCrashWindow('request-popup')
    expect(bridge.layoutRequestPopup).toHaveBeenCalledExactlyOnceWith(false, 0)
  })

  it('仅在悬浮窗错误界面渲染关闭按钮，普通窗口只保留重新加载按钮', () => {
    const renderCrashed = (windowKind: 'default' | 'desktop-pet' | 'request-popup') => {
      const boundary = new WindowErrorBoundary({ children: null, windowKind })
      boundary.state = { error: 'boom' }
      return renderToStaticMarkup(createElement(() => boundary.render()))
    }
    const defaultHtml = renderCrashed('default')
    expect(defaultHtml).toContain('window-error-boundary')
    expect(defaultHtml.match(/<button /g)).toHaveLength(1)

    const petHtml = renderCrashed('desktop-pet')
    expect(petHtml.match(/<button /g)).toHaveLength(2)

    const popupHtml = renderCrashed('request-popup')
    expect(popupHtml.match(/<button /g)).toHaveLength(2)
  })

  it('macOS inset 标题栏样式中不对 .detail-empty 内的交互控件应用 drag 区域，且悬浮窗内边距对齐 4px 刻度', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../styles.css'), 'utf8')
    expect(css).toContain("[data-titlebar='inset'] :is(.detail-header, .detail-empty) :is(button, a, input, select, textarea)")
    expect(css).toMatch(/:root:is\(\[data-window='desktop-pet'\], \[data-window='request-popup'\]\) \.window-error-boundary\s*\{[^}]*padding:\s*8px;/s)
  })
})
