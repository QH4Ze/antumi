import { describe, expect, it } from 'vitest'
import { toastBottom } from './toast-bottom'

const phone = { window: 874, top: 62 }

describe('where a toast sits', () => {
  it('stays where the page puts it with the keyboard away, whatever the composer holds', () => {
    expect(toastBottom({ ...phone, rest: 130, keyboard: 0 })).toBe(130)
    expect(toastBottom({ ...phone, rest: 130, keyboard: 0, footer: 220 })).toBe(130)
    expect(toastBottom({ ...phone, rest: 80, keyboard: 0, below: 90 })).toBe(80)
  })

  it('clears the keyboard and the composer, counting the bottom inset once', () => {
    expect(toastBottom({ ...phone, rest: 130, keyboard: 336 })).toBe(344)
    expect(toastBottom({ ...phone, rest: 130, keyboard: 336, footer: 110 })).toBe(454)
  })

  it('follows the composer as attachments and lines make it taller', () => {
    expect(toastBottom({ ...phone, rest: 130, keyboard: 336, footer: 230 })).toBe(574)
  })

  it('leaves out what lies below the view it is in', () => {
    expect(toastBottom({ ...phone, rest: 8, keyboard: 336, below: 90 })).toBe(254)
  })

  it('never comes down for a keyboard lower than its place', () => {
    expect(toastBottom({ ...phone, rest: 130, keyboard: 55 })).toBe(130)
  })

  it('stays below the status bar in a short window', () => {
    expect(toastBottom({ window: 420, top: 24, rest: 96, keyboard: 280, footer: 110 })).toBe(340)
  })
})
