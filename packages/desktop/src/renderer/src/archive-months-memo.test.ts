import { container } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConversationList } from './components/ConversationList'
import { coreOf, removeHost } from './hosts'
import { setLanguage, setLocale } from './i18n'
import { usePreferences } from './preferences'
import { byId, chat, connected, HERE } from './test-two-hosts'
import { useWindow } from './window-store'

// Each time the archive is put into months.
const months = vi.hoisted((): string[][] => [])
vi.mock('./conversation-list-items', async (original) => {
  const items = await original<typeof import('./conversation-list-items')>()
  return {
    ...items,
    arrangeItems: (...args: Parameters<typeof items.arrangeItems>) => {
      const groups = items.arrangeItems(...args)
      if (args[1] === 'month' && args[3]?.separatePinned === false) months.push(groups.map((group) => group.label ?? ''))
      return groups
    }
  }
})

let root: Root
const draw = () => act(() => root.render(createElement(ConversationList)))
const archived = (n: number, month: number) => chat(n, `Old ${n}`, { updatedAt: new Date(2026, month, 5).getTime(), archivedAt: 1 })

beforeEach(() => {
  setLocale('en')
  connected(HERE, { conversations: byId(archived(1, 1)) })
  usePreferences.setState({
    ...usePreferences.getInitialState(), conversationKinds: 'all', conversationGroup: 'month', conversationSort: 'recent',
    showArchivedConversations: true, archivedConversationsOpen: true,
  }, true)
  useWindow.setState({ ...useWindow.getInitialState(), section: 'conversations' }, true)
  root = createRoot(container().element)
  months.length = 0
})
afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  setLocale('en')
})

it('puts the archive into months again only when it or the language changed', async () => {
  draw()
  const first = months.length
  expect(months.at(-1)).toEqual(['February 2026'])
  draw()
  expect(months).toHaveLength(first)
  act(() => coreOf(HERE).setState({ conversations: byId(archived(1, 1), archived(2, 3)) }))
  expect(months.at(-1)).toEqual(['April 2026', 'February 2026'])
  // The window draws everything anew on a change of language.
  await act(() => setLanguage('zh-CN'))
  draw()
  expect(months.at(-1)?.[0]).toContain('4')
  expect(months.at(-1)?.[0]).not.toContain('April')
})
