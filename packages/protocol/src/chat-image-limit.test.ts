import { expect, it } from 'vitest'
import { chatImageLimit } from './agents'
import { DEFAULT_CHAT_IMAGES, MAX_CHAT_IMAGES, UNMEASURED_CHAT_IMAGES } from './attachments'
import { AGENT_KINDS } from './agent'

it('gives each agent its own limit, and the default to one not measured or an older core', () => {
  const features = ['chat-image-limits']
  expect(chatImageLimit('claude', features)).toBe(100)
  expect(chatImageLimit('codex', features)).toBe(100)
  expect(chatImageLimit('gemini', features)).toBe(UNMEASURED_CHAT_IMAGES)
  expect(chatImageLimit('kiro', features)).toBe(10)
  expect(chatImageLimit(null, features)).toBe(DEFAULT_CHAT_IMAGES)
  expect(chatImageLimit('claude', ['chat-images'])).toBe(DEFAULT_CHAT_IMAGES)
  // conversations.send refuses more than MAX_CHAT_IMAGES whoever the agent is.
  for (const kind of AGENT_KINDS) expect(chatImageLimit(kind, features)).toBeLessThanOrEqual(MAX_CHAT_IMAGES)
})
