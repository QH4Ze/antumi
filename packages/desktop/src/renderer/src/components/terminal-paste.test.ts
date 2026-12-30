import { expect, it } from 'vitest'
import { isTerminalPasteKey } from './terminal-paste'

const key = { key: 'v', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }

it('takes Ctrl+V for a paste on Windows only', () => {
  expect(isTerminalPasteKey(key, true)).toBe(true)
  expect(isTerminalPasteKey({ ...key, key: 'V' }, true)).toBe(true)
  expect(isTerminalPasteKey(key, false)).toBe(false)
})

it.each([{ key: 'c' }, { ctrlKey: false }, { altKey: true }, { metaKey: true }, { shiftKey: true }])('leaves other keys to the terminal: %j', (fields) => {
  expect(isTerminalPasteKey({ ...key, ...fields }, true)).toBe(false)
})
