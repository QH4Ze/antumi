import { describe, expect, it, vi } from 'vitest'
import { UNNAMED_CONVERSATION, type Conversation } from '@antumi/protocol'
import { create } from 'zustand'
import { showUnnamed } from './unnamed-conversations'

vi.mock('./i18n', () => ({ t: () => 'New conversation' }))

const conversation = (id: string, title: string, titleLocked = false): Conversation => ({
  id, title, titleLocked, agent: 'claude', workspacePath: '/repo', projectPaths: ['/repo'], managedWorkspace: false, sessionId: null, createdAt: 0, updatedAt: 0
})

describe('a conversation nothing has named', () => {
  it('reads in the phone’s language however it is written, and leaves given names alone', () => {
    const store = create<{ conversations: Record<string, Conversation>; notice: string | null }>()(() => ({ conversations: {}, notice: null }))
    showUnnamed(store)
    store.setState({ conversations: { a: conversation('a', UNNAMED_CONVERSATION), b: conversation('b', 'Review invoice totals') } })
    store.setState((state) => ({ conversations: { ...state.conversations, c: conversation('c', UNNAMED_CONVERSATION), d: conversation('d', UNNAMED_CONVERSATION, true) } }))
    store.setState({ notice: 'kept' })
    expect(Object.values(store.getState().conversations).map((each) => each.title)).toEqual(['New conversation', 'Review invoice totals', 'New conversation', UNNAMED_CONVERSATION])
    expect(store.getState().notice).toBe('kept')
  })
})
