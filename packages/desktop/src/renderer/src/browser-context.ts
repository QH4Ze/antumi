import { roomForImages } from './attachment-images'
import { chatImageLimit, MAX_CHAT_IMAGES, type BrowserPageContext, type BrowserTab, type ChatImage } from '@antumi/protocol'
import { t } from './i18n'
import { insertIntoComposer } from './composer-insertions'
import { openConversationDraft, selectConversation, selectTask, type CoreState } from './core-store'
import { useWindow, type WindowState } from './window-store'
import { focusChatInput } from './helper-conversations'
import { composerDraft } from './composer-drafts'
import { sendPanelBrowserContext } from './desktop-bridge'
import { panelKindFromHash } from '../../shared/panel-window'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

export function browserConversationTarget(w: WindowState, state: Pick<CoreState, 'conversations' | 'tasks'>, tab: BrowserTab): string | null {
  if (!w.overviewOpen && w.section === 'conversations' && w.conversationDraft) return null
  const selected = w.overviewOpen ? null : w.section === 'conversations' && !w.conversationDraft ? w.selectedConversationId
    : w.section === 'tasks' && w.selectedId ? state.tasks[w.selectedId]?.conversationId : null
  const candidate = selected ?? tab.conversationId
  const conversation = candidate ? state.conversations[candidate] : null
  if (!conversation) return candidate && Object.values(state.tasks).some((task) => task.conversationId === candidate) ? candidate : null
  if (conversation.archivedAt != null) return null
  return conversation.parentConversationId ?? conversation.id
}

type ConversationChoice = { id: string; title: string }

// Every chat a page can be shared with, the latest first: a task's chat among the rest by when its
// task last moved, not after them all.
export function browserConversationChoices(state: Pick<CoreState, 'conversations' | 'tasks'>): ConversationChoice[] {
  const choices = new Map(Object.values(state.conversations).filter((item) => item.archivedAt == null && !item.parentConversationId).map((item) => [item.id, { id: item.id, title: item.title, at: item.updatedAt }]))
  for (const task of Object.values(state.tasks)) if (task.conversationId && !choices.has(task.conversationId)) choices.set(task.conversationId, { id: task.conversationId, title: task.title, at: task.updatedAt })
  return [...choices.values()].sort((a, b) => b.at - a.at).map(({ id, title }) => ({ id, title }))
}

// The first of them, and how many more there are to show. The picked one stays listed wherever it
// falls, or the select could not show it.
export function shownChoices(choices: readonly ConversationChoice[], count: number, picked: string | null): { shown: ConversationChoice[]; more: number } {
  const shown = choices.slice(0, count)
  const keep = picked && !shown.some((item) => item.id === picked) ? choices.find((item) => item.id === picked) : undefined
  return { shown: keep ? [...shown, keep] : shown, more: Math.max(0, choices.length - count - (keep ? 1 : 0)) }
}

export function browserContextText(context: BrowserPageContext, tabId: string, options?: { includeStyles?: boolean }): string {
  return [
    `${t('BrowserActions.page')}: ${context.title || context.url}\n${context.url}\n${t('BrowserActions.tab')}: ${tabId}`,
    context.text && `${t('BrowserActions.selectedText')}:\n${context.text}`,
    context.selector && `${t('BrowserActions.element')}: ${context.selector}`,
    context.html && `HTML:\n${context.html}`,
    options?.includeStyles && Object.keys(context.styles).length > 0 && `CSS:\n${Object.entries(context.styles).map(([key, value]) => `${key}: ${value};`).join('\n')}`
  ].filter(Boolean).join('\n\n')
}

export function mergeComposerImages(current: readonly ChatImage[], incoming: readonly ChatImage[], limit: number): ChatImage[] {
  const { images, full } = roomForImages(current, incoming, limit)
  if (full) useWindow.setState({ error: full === 'count' ? t('ChatImages.upToImagesPerMessage', { MAX_CHAT_IMAGES: limit }) : t('ChatImages.totalTooLarge') })
  return images
}

export async function sendBrowserContextToComposer(host: HostKey, tab: BrowserTab, text: string, images: readonly ChatImage[] = []): Promise<boolean> {
  if (typeof location === 'undefined' || !panelKindFromHash(location.hash)) return insertBrowserContext(host, tab, text, images)
  try {
    if (await sendPanelBrowserContext({ tab, text, images: [...images] })) return true
    useWindow.setState({ error: t('PanelWindow.sendFailed') })
  } catch (error) {
    useWindow.setState({ error: error instanceof Error ? error.message : String(error) })
  }
  return false
}

// Only the main renderer owns composers and their pending insertions.
export function insertBrowserContext(host: HostKey, tab: BrowserTab, text: string, images: readonly ChatImage[] = []): boolean {
  const state = coreOf(host).getState()
  const w = useWindow.getState()
  const target = browserConversationTarget(w, state, tab)
  if (!target && !w.conversationDraft) openConversationDraft(host)
  const key = target ?? (w.conversationDraft ? w.conversationDraftFrom?.key ?? null : null)
  const draft = composerDraft(key)
  // Only its page knows a draft's agent; it checks again as it takes them (mergeComposerImages).
  const limit = target ? chatImageLimit(state.conversations[target]?.agent ?? null, state.rpc?.features ?? []) : MAX_CHAT_IMAGES
  if (draft.images.length + images.filter((image) => !draft.images.some((known) => known.id === image.id)).length > limit) {
    useWindow.setState({ error: t('ChatImages.upToImagesPerMessage', { MAX_CHAT_IMAGES: limit }) })
    return false
  }
  insertIntoComposer(key, { text, images })
  if (target) {
    const task = Object.values(state.tasks).find((task) => task.conversationId === target)
    if (task && (w.section !== 'tasks' || w.selectedId !== task.id)) selectTask(task.id)
    else if (!task && (w.section !== 'conversations' || w.selectedConversationId !== target || w.overviewOpen)) selectConversation(target)
    focusChatInput(target)
  }
  return true
}
