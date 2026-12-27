import { describe, expect, it } from 'vitest'
import { conversationFinished } from './conversation-alerts'
import type { Conversation } from './conversation'
import { isQuietReply, mayBecomeQuietReply } from './quiet-reply'

describe('a reply that says there is nothing to say', () => {
  it.each([
    ['NO_REPLY'], ['  NO_REPLY\n\n'], ['`NO_REPLY`'], ['**NO_REPLY**'], ['NO_REPLY。'], ['NO_REPLY.'], ['`NO_REPLY`。'], ['"NO_REPLY"'],
    ['```\nNO_REPLY\n```'], ['```text\nNO_REPLY\n```'], ['```NO_REPLY```'], ['no_reply']
  ])('reads %j as one', (text) => expect(isQuietReply(text)).toBe(true))

  it.each([
    [''], ['好的'], ['NO_REPLY，不过 CI 挂了'], ['看完了，没有变化。\n\nNO_REPLY'], ['NO_REPLY\n\n另外：有一个 PR 等你看'], ['NO REPLY'], ['NO_REPLY_NEEDED'],
    ['没有要说的，所以只回 `NO_REPLY`'], ['```\nNO_REPLY\n```\n\n日志见上'], ['NO_REPLY NO_REPLY']
  ])('leaves %j to be read', (text) => expect(isQuietReply(text)).toBe(false))
})

describe('a reply still being written', () => {
  it('may become one at every step of the way there', () => {
    for (const whole of ['NO_REPLY', '**NO_REPLY**', '「NO_REPLY」。', '```text\nNO_REPLY\n```', '```NO_REPLY```', '  no_reply\n']) {
      for (let end = 0; end <= whole.length; end += 1) expect(mayBecomeQuietReply(whole.slice(0, end)), whole.slice(0, end)).toBe(true)
    }
  })

  it.each([['Not'], ['好'], ['NO REPLY'], ['NO_REPLY，不过'], ['NO_REPLY_'], ['NO_REPLY NO'], ['`npm'], ['```ts\nconst']])('has something to say at %j', (text) => {
    expect(mayBecomeQuietReply(text)).toBe(false)
  })
})

it('takes a quiet turn for no news, and the next one that speaks for some', () => {
  const at = (id: string, quiet?: true) => ({ lastTurn: { stageId: 's', id, state: 'completed', ...(quiet ? { quiet } : {}) } }) as unknown as Conversation
  expect(conversationFinished(at('a'), at('b', true))).toBe(false)
  expect(conversationFinished(at('b', true), at('c'))).toBe(true)
})
