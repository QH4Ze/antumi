import { UNNAMED_CONVERSATION, type Conversation } from '@antumi/protocol'
import type { CoreState, HostStore } from './host-store'
import { t, useLocale } from './i18n'

// What one still without a name has been called here: core's own words, then each language's shown since.
const placeholders = new Set([UNNAMED_CONVERSATION])

function shown(conversation: Conversation): Conversation {
  if (conversation.titleLocked || !placeholders.has(conversation.title)) return conversation
  const title = t('ConversationDraft.newConversation')
  placeholders.add(title)
  return title === conversation.title ? conversation : { ...conversation, title }
}

// A conversation nothing has named yet reads in the interface's language wherever it is shown. Done
// where the store is written, so no list, notice or menu has to think of it.
export function showUnnamed(store: HostStore): void {
  const write = store.setState
  store.setState = (change: Partial<CoreState> | ((state: CoreState) => Partial<CoreState>)) => {
    const held = store.getState()
    const next = typeof change === 'function' ? change(held) : change
    const list = next.conversations
    if (!list || list === held.conversations) return write(next)
    const renamed = Object.values(list).filter((each) => each !== held.conversations[each.id]).map(shown).filter((each) => each !== list[each.id])
    write(renamed.length === 0 ? next : { ...next, conversations: { ...list, ...Object.fromEntries(renamed.map((each) => [each.id, each])) } })
  }
}

export function followLanguageOfUnnamed(stores: () => Iterable<HostStore>): void {
  useLocale.subscribe((next, previous) => {
    if (next.language === previous.language) return
    for (const store of stores()) {
      const { conversations } = store.getState()
      const renamed = Object.values(conversations).map(shown).filter((each) => each !== conversations[each.id])
      if (renamed.length > 0) store.setState({ conversations: { ...conversations, ...Object.fromEntries(renamed.map((each) => [each.id, each])) } })
    }
  })
}
