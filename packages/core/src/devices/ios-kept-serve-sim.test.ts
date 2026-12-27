import { expect, it, vi } from 'vitest'
import { KeptServeSims } from './ios-kept-serve-sim'
import type { ServeSim } from './ios-serve-sim'

function serveSim(): ServeSim {
  return {
    onConfig: () => {}, onEnd: () => {}, close: vi.fn(async () => {}), send: () => {}, settle: async () => {}, paste: async () => {},
    config: () => { throw new Error('closed') }, elements: async () => [], foreground: async () => null, video: () => ({ stop: () => {} })
  }
}

it('has one at hand for a while, then ends it', async () => {
  const kept = new KeptServeSims(20)
  const one = serveSim()
  kept.keep('U', one)
  expect(kept.take('other')).toBeNull()
  expect(kept.take('U')).toBe(one)
  expect(kept.take('U')).toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(one.close).not.toHaveBeenCalled()
  kept.keep('U', one)
  await vi.waitFor(() => expect(one.close).toHaveBeenCalledOnce())
})

it('forgets one that ended by itself', () => {
  const kept = new KeptServeSims(20)
  const one = serveSim()
  kept.keep('U', one)
  one.onEnd?.('gone')
  expect(kept.take('U')).toBeNull()
})
