import { expect, it } from 'vitest'
import { takesEscape } from './Popover'

const escape = { key: 'Escape', defaultPrevented: false, isComposing: false, keyCode: 27 }
const holding = (...open: string[]) => ({
  querySelector: (selector: string) => selector.split(', ').find((each) => open.includes(each)) ?? null
})

it('closes on Escape only when nothing opened inside it is still open', () => {
  expect(takesEscape(escape, holding())).toBe(true)
  expect(takesEscape(escape, holding('.menu[role="dialog"]'))).toBe(false)
  expect(takesEscape(escape, holding('.context-menu'))).toBe(false)
})

it('leaves an Escape already used, or one an input method is taking', () => {
  expect(takesEscape({ ...escape, defaultPrevented: true }, holding())).toBe(false)
  expect(takesEscape({ ...escape, isComposing: true }, holding())).toBe(false)
  expect(takesEscape({ ...escape, keyCode: 229 }, holding())).toBe(false)
  expect(takesEscape({ ...escape, key: 'Enter' }, holding())).toBe(false)
})
