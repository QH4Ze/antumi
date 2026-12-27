import { UNNAMED_CONVERSATION, type Conversation } from '@antumi/protocol'
import type { StoreApi } from 'zustand'
import { t } from './i18n'

type Listed = { conversations: Record<string, Conversation> }

// A conversation nothing has named yet carries core's Chinese placeholder: it reads in the phone's
// language wherever it is shown. Done where the store is written, so no screen has to think of it.
export function showUnnamed<S extends Listed>(store: Pick<StoreApi<S>, 'getState' | 'setState'>): void {
  const write = store.setState
  store.setState = (change: S | Partial<S> | ((state: S) => S | Partial<S>)) => {
    const held = store.getState()
    const next = typeof change === 'function' ? change(held) : change
    const list = next.conversations
    if (!list || list === held.conversations) return write(next)
    const unnamed = Object.values(list).filter((each) => each !== held.conversations[each.id] && !each.titleLocked && each.title === UNNAMED_CONVERSATION)
    write(unnamed.length === 0 ? next : { ...next, conversations: { ...list, ...Object.fromEntries(unnamed.map((each) => [each.id, { ...each, title: t('newConversation') }])) } })
  }
}
