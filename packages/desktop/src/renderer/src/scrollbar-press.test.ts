import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pressedScrollbar } from './scrollbar-press'

class Box extends EventTarget {
  constructor(readonly children: Box[] = [], readonly clientWidth = 300, readonly clientHeight = 200) { super() }
  contains(other: unknown): boolean { return other === this || this.children.some((child) => child.contains(other)) }
}

const inline = new Box([], 0, 0)
const codeBlock = new Box()
const container = new Box([inline, codeBlock])
const page = new Box([container])
const sidebar = new Box()

const press = (target: Box, offsetX: number, offsetY: number) =>
  pressedScrollbar({ target, offsetX, offsetY }, container as unknown as Node)

describe('a press on a scrollbar', () => {
  beforeAll(() => { vi.stubGlobal('HTMLElement', Box) })
  afterAll(() => { vi.unstubAllGlobals() })

  it('is one past the shown area, to the right or below', () => {
    expect(press(container, 305, 40)).toBe(true)
    expect(press(container, 40, 205)).toBe(true)
    expect(press(container, 40, 40)).toBe(false)
  })

  it('counts what scrolls the container and what scrolls inside it', () => {
    expect(press(page, 305, 40)).toBe(true)
    expect(press(codeBlock, 40, 205)).toBe(true)
    expect(press(sidebar, 305, 40)).toBe(false)
  })

  it('is never one on an inline element', () => {
    expect(press(inline, 12, 8)).toBe(false)
  })
})
