import { describe, expect, it } from 'vitest'
import { keepList, keepMap, keepSet } from './kept-value'

describe('keeping an unchanged value', () => {
  const item = { id: 'a' }

  it('hands back the one from before when it holds the same', () => {
    const list = [item]
    const map = new Map([['a', item]])
    const set = new Set(['a'])
    expect(keepList(list, [item])).toBe(list)
    expect(keepMap(map, new Map([['a', item]]))).toBe(map)
    expect(keepSet(set, new Set(['a']))).toBe(set)
  })

  it('takes the new one when anything in it differs, an equal copy included', () => {
    const list = [{ ...item }]
    const map = new Map([['a', { ...item }]])
    const renamed = new Map([['b', undefined]])
    const set = new Set(['b'])
    expect(keepList([item], list)).toBe(list)
    expect(keepMap(new Map([['a', item]]), map)).toBe(map)
    expect(keepMap(new Map([['a', undefined]]), renamed)).toBe(renamed)
    expect(keepSet(new Set(['a']), set)).toBe(set)
  })
})
