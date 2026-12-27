import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Environment } from '@antumi/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWindow } from '../window-store'
import { endFeatureTour, startFeatureTour, useFeatureTour } from '../feature-tour-controller'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { useFirstRunSetup } from '../setup-controller'
import { FeatureTour } from './FeatureTour'
import { TEST_HOST, inTestHost, testCore } from '../test-host'

type Rect = { left: number; top: number; width: number; height: number }
type Listener = (event?: unknown) => void

// A style object React writes to, as a CSSStyleDeclaration in little: values by name.
function makeStyle() {
  const values: Record<string, string> = {}
  return Object.assign(values, {
    setProperty(name: string, value: string) { values[name] = value },
    getPropertyValue(name: string) { return values[name] ?? '' }
  })
}

// A minimal DOM, as agent-models.test.ts has, for React to mount the tour and run its effects. The
// page's own elements are few and made by each test; what a frame does is the test's to run.
const page = vi.hoisted(() => {
  class FakeNode {
    nodeType: number
    nodeName: string
    parentNode: FakeNode | null = null
    childNodes: FakeNode[] = []
    ownerDocument: FakeDocument | null
    constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument | null) {
      this.nodeType = nodeType
      this.nodeName = nodeName
      this.ownerDocument = ownerDocument
    }
    get firstChild(): FakeNode | null { return this.childNodes[0] ?? null }
    get lastChild(): FakeNode | null { return this.childNodes[this.childNodes.length - 1] ?? null }
    get nextSibling(): FakeNode | null {
      if (!this.parentNode) return null
      const index = this.parentNode.childNodes.indexOf(this)
      return index >= 0 ? this.parentNode.childNodes[index + 1] ?? null : null
    }
    appendChild<T extends FakeNode>(child: T): T { return this.insertBefore(child, null) }
    insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
      if (child.parentNode) child.parentNode.removeChild(child)
      const index = before ? this.childNodes.indexOf(before) : -1
      if (index >= 0) this.childNodes.splice(index, 0, child)
      else this.childNodes.push(child)
      child.parentNode = this
      return child
    }
    removeChild<T extends FakeNode>(child: T): T {
      const index = this.childNodes.indexOf(child)
      if (index >= 0) {
        this.childNodes.splice(index, 1)
        child.parentNode = null
      }
      return child
    }
    remove() { this.parentNode?.removeChild(this) }
    addEventListener() {}
    removeEventListener() {}
    set textContent(_value: string) { this.childNodes = [] }
    get textContent(): string { return this.childNodes.map((child) => child.textContent).join('') }
    get isConnected(): boolean { return this.nodeType === 9 || (this.parentNode?.isConnected ?? false) }
  }

  class FakeElement extends FakeNode {
    tagName: string
    namespaceURI = 'http://www.w3.org/1999/xhtml'
    attributes = new Map<string, string>()
    rect: Rect = { left: 0, top: 0, width: 0, height: 0 }
    style = makeStyle()
    constructor(tag: string, doc: FakeDocument) {
      super(1, tag.toUpperCase(), doc)
      this.tagName = tag.toUpperCase()
    }
    setAttribute(name: string, value: string) { this.attributes.set(name, String(value)) }
    getAttribute(name: string): string | null { return this.attributes.get(name) ?? null }
    removeAttribute(name: string) { this.attributes.delete(name) }
    set className(value: string) { this.attributes.set('class', value) }
    get className(): string { return this.attributes.get('class') ?? '' }
    // Matches what the tour asks: a class, or an attribute whatever its value.
    matches(selector: string): boolean {
      return selector.split(',').some((part) => {
        const name = part.trim()
        if (name.startsWith('.')) return this.className.split(/\s+/).includes(name.slice(1))
        if (name.startsWith('[')) return this.attributes.has(name.slice(1, -1))
        return false
      })
    }
    closest(selector: string): FakeElement | null {
      for (let node: FakeNode | null = this; node; node = node.parentNode) {
        if (node instanceof FakeElement && node.matches(selector)) return node
      }
      return null
    }
    getBoundingClientRect(): Rect { return this.rect }
    get offsetWidth(): number { return 300 }
    get offsetHeight(): number { return 140 }
    focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this }
  }

  class FakeDocument extends FakeNode {
    documentElement: FakeElement
    body: FakeElement
    activeElement: FakeElement
    defaultView: unknown
    constructor() {
      super(9, '#document', null)
      this.ownerDocument = this
      this.documentElement = new FakeElement('html', this)
      this.body = new FakeElement('body', this)
      this.activeElement = this.body
      this.appendChild(this.documentElement)
      this.documentElement.appendChild(this.body)
    }
    createElement(tag: string) { return new FakeElement(tag, this) }
    createElementNS(_namespace: string, tag: string) { return new FakeElement(tag, this) }
    createTextNode(text: string) { return new FakeNode(3, text, this) }
    createComment(text: string) { return new FakeNode(8, text, this) }
    // Asked only for a data-tour-target: answered from what the test put on the page.
    querySelectorAll(selector: string): NodeListOf<HTMLElement> {
      const name = /data-tour-target="([^"]*)"/.exec(selector)?.[1] ?? ''
      return (targets.get(name) ?? []).filter((element) => element.isConnected) as unknown as NodeListOf<HTMLElement>
    }
  }

  // React looks into the focused document through frames; there are none here.
  class FakeIFrameElement extends FakeElement {
    constructor(doc: FakeDocument) { super('iframe', doc) }
  }

  const doc = new FakeDocument()
  // The elements on the page carrying each data-tour-target.
  const targets = new Map<string, FakeElement[]>()
  const listeners = new Map<string, Listener[]>()
  let frames = new Map<number, FrameRequestCallback>()
  let nextFrame = 1
  const window = {
    document: doc,
    innerWidth: 1200,
    innerHeight: 800,
    antumi: undefined,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener(type: string, listener: Listener) { listeners.set(type, [...listeners.get(type) ?? [], listener]) },
    removeEventListener(type: string, listener: Listener) { listeners.set(type, (listeners.get(type) ?? []).filter((each) => each !== listener)) },
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeIFrameElement,
    Element: FakeElement,
    Node: FakeNode
  }
  doc.defaultView = window
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
  vi.stubGlobal('HTMLElement', FakeElement)
  vi.stubGlobal('HTMLIFrameElement', FakeIFrameElement)
  vi.stubGlobal('Element', FakeElement)
  vi.stubGlobal('Node', FakeNode)
  vi.stubGlobal('getComputedStyle', () => ({ display: 'block', visibility: 'visible' }))
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(nextFrame, callback); return nextFrame++ })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })

  return {
    doc,
    // Puts an element with the target's name on the page, where said.
    show(name: string, rect: Rect): FakeElement {
      const element = new FakeElement('button', doc)
      element.setAttribute('data-tour-target', name)
      element.rect = rect
      doc.body.appendChild(element)
      targets.set(name, [...targets.get(name) ?? [], element])
      return element
    },
    hide(name: string): void {
      for (const element of targets.get(name) ?? []) element.remove()
      targets.delete(name)
    },
    // What the last test left on the page goes.
    clear(): void {
      for (const name of [...targets.keys()]) this.hide(name)
    },
    fire(type: string): void { for (const listener of listeners.get(type) ?? []) listener() },
    listening(): number { return [...listeners.values()].reduce((sum, each) => sum + each.length, 0) },
    // Runs what the page asked for the next frame, once.
    frame(): void {
      const due = [...frames]
      frames = new Map()
      for (const [id, callback] of due) {
        frames.delete(id)
        callback(0)
      }
    }
  }
})

let container: HTMLElement | null = null
let root: Root | null = null

// As App has it: the first run's hook beside the tour.
function FirstRun() {
  useFirstRunSetup()
  return createElement(FeatureTour)
}

const mount = async () => {
  await act(async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    root.render(inTestHost(createElement(FirstRun)))
  })
}
const frames = async (count: number) => {
  for (let index = 0; index < count; index += 1) await act(async () => { page.frame() })
}
// What the first run waits for: a connection, and the environment and the sources in.
const environment: Environment = { checks: [], checkedAt: 0, searchPath: [] }
const ready = () => act(async () => { testCore.setState({ connection: 'connected', environment, sources: [] }) })
const card = (): HTMLElement => {
  const find = (node: Node): HTMLElement | null => {
    if (node instanceof HTMLElement && node.tagName === 'ASIDE') return node
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const found = find(child)
      if (found) return found
    }
    return null
  }
  const found = container ? find(container) : null
  if (!found) throw new Error('the tour has no card')
  return found
}

beforeEach(async () => {
  page.clear()
  testCore.setState({ ...testCore.getInitialState() }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES }, true)
  useFeatureTour.setState({ step: null, missing: 0 })
  await mount()
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container = null
})

describe('FeatureTour on the page', () => {
  it('does not start by itself, for whoever is new or not', async () => {
    page.show('overview', { left: 12, top: 300, width: 160, height: 28 })
    await ready()
    expect(usePreferences.getState().setup.status).toBe('active')
    expect(useFeatureTour.getState().step).toBeNull()
  })

  it('rings the step\'s target and places the card beside it', async () => {
    const target = page.show('overview', { left: 12, top: 300, width: 160, height: 28 })
    await act(async () => { startFeatureTour(TEST_HOST) })
    // Measured first, shown once placed: nothing is on screen before the frame that finds the target.
    expect(card().getAttribute('data-side')).toBeNull()
    expect(target.getAttribute('data-tour-ring')).toBeNull()
    await frames(1)
    expect(card().getAttribute('data-side')).toBe('right')
    // The ring stands 5 off the target, and the card 10 off the ring.
    expect(card().style.left).toBe('187px')
    expect(card().style.top).toBe('244px')
    expect(card().style.getPropertyValue('--tour-arrow')).toBe('70px')
    expect(target.getAttribute('data-tour-ring')).toBe('')
    expect(document.activeElement).toBe(card())
  })

  it('follows the target when the page scrolls', async () => {
    const target = page.show('overview', { left: 12, top: 300, width: 160, height: 28 })
    await act(async () => { startFeatureTour(TEST_HOST) })
    await frames(40)
    target.rect = { left: 12, top: 180, width: 160, height: 28 }
    page.fire('scroll')
    await frames(1)
    expect(card().style.top).toBe('124px')
  })

  it('passes over a step whose target is not on the page', async () => {
    page.show('new-conversation', { left: 240, top: 60, width: 24, height: 24 })
    await act(async () => { startFeatureTour(TEST_HOST) })
    await frames(29)
    expect(useFeatureTour.getState().step).toBe(0)
    await frames(1)
    expect(useFeatureTour.getState().step).toBe(1)
    await frames(1)
    // The page's list header is high in the window, so the card hangs below the target.
    expect(card().getAttribute('data-side')).toBe('bottom')
    expect(card().style.left).toBe('102px')
    expect(card().style.top).toBe('99px')
  })

  it('lets go of a target the user left, and rings it again on coming back', async () => {
    const target = page.show('overview', { left: 12, top: 300, width: 160, height: 28 })
    await act(async () => { startFeatureTour(TEST_HOST) })
    await frames(1)
    expect(card().getAttribute('data-side')).toBe('right')
    page.hide('overview')
    page.fire('resize')
    await frames(1)
    // Not ringed in a corner: the card waits aside, and the step stays.
    expect(card().getAttribute('data-side')).toBe('none')
    expect(card().style.left).toBe('')
    expect(target.getAttribute('data-tour-ring')).toBeNull()
    await frames(40)
    expect(useFeatureTour.getState().step).toBe(0)
    const again = page.show('overview', { left: 12, top: 300, width: 160, height: 28 })
    page.fire('resize')
    await frames(1)
    expect(card().getAttribute('data-side')).toBe('right')
    expect(card().style.left).toBe('187px')
    expect(again.getAttribute('data-tour-ring')).toBe('')
  })

  it('leaves nothing behind once it ends', async () => {
    const trigger = page.show('help', { left: 8, top: 760, width: 30, height: 30 })
    trigger.focus()
    const ringed = page.show('overview', { left: 12, top: 300, width: 160, height: 28 })
    const watching = page.listening()
    await act(async () => { startFeatureTour(TEST_HOST) })
    await frames(1)
    // Escape, a resize and a scroll.
    expect(page.listening()).toBe(watching + 3)
    await act(async () => { endFeatureTour(TEST_HOST) })
    expect(container?.childNodes.length).toBe(0)
    expect(page.listening()).toBe(watching)
    expect(ringed.getAttribute('data-tour-ring')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
