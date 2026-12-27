import { expect, it } from 'vitest'
import { ConversationLinks } from './conversation-links'

const FIRST = '0a1b2c3d-1111-4222-8333-444455556666'
const SECOND = '9f8e7d6c-2222-4333-8444-555566667777'

it('keeps a link until the window takes it, once', () => {
  const links = new ConversationLinks()
  expect(links.receive(['/opt/Antumi/antumi', '--no-sandbox', `antumi://conversation/${FIRST}`])).toBe(true)
  expect(links.take()).toBe(FIRST)
  expect(links.take()).toBeNull()
})

it('opens the last of several', () => {
  const links = new ConversationLinks()
  links.receive([`antumi://conversation/${FIRST}`])
  links.receive([`antumi://conversation/${SECOND}`])
  expect(links.take()).toBe(SECOND)
})

it('takes nothing but the reference of a conversation', () => {
  const links = new ConversationLinks()
  const others = ['antumi://pair?p=x', 'antumi://conversation/', 'antumi://conversation/../x', `antumi://conversation/${FIRST}?send=hi`, `antumi://squad/${FIRST}`, `https://example.com/${FIRST}`, FIRST, '--flag']
  expect(links.receive(others)).toBe(false)
  expect(links.take()).toBeNull()
})

it('is not lost to a launch without a link', () => {
  const links = new ConversationLinks()
  links.receive([`antumi://conversation/${FIRST}`])
  expect(links.receive(['/opt/Antumi/antumi'])).toBe(false)
  expect(links.take()).toBe(FIRST)
})
