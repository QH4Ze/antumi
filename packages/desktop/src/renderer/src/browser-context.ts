import { roomForImages } from './attachment-images'
import { chatImageLimit, MAX_CHAT_IMAGES, type BrowserCaptureMode, type BrowserPageContext, type BrowserTab, type ChatImage } from '@antumi/protocol'
import { t } from './i18n'
import { BROWSER_QUOTE, identifyQuotes } from './chat-quotes'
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

const LABEL_TEXT = 60
const QUOTED_TEXT = 2000
const QUOTED_HTML = 4000
const cut = (text: string, limit: number) => text.length > limit ? `${text.slice(0, limit)}…` : text

// What was picked on a page as one quote: a line that names it, which is all the chat shows of it,
// then what the agent finds it by. An element's words are in its HTML. Cut short: the agent can read the rest on the page.
export function browserQuoteText(mode: BrowserCaptureMode, context: BrowserPageContext, tabId: string, options?: { includeStyles?: boolean }): string {
  const words = context.text.replace(/\s+/g, ' ').trim()
  const element = context.selector?.split(' > ').at(-1)?.replace(/:nth-of-type\(\d+\)$/, '')
  const label = mode === 'element' ? [element, cut(words, LABEL_TEXT)].filter(Boolean).join(' · ')
    : mode === 'selection' ? cut(words, 200)
      : `${t(mode === 'region' ? 'BrowserActions.captureRegion' : 'BrowserActions.capturePage')} · ${context.title || context.url}`
  return [label, browserContextText({ ...context, text: mode === 'element' ? '' : cut(context.text, QUOTED_TEXT), html: cut(context.html, QUOTED_HTML) }, tabId, options)].join('\n')
}

export function mergeComposerImages(current: readonly ChatImage[], incoming: readonly ChatImage[], limit: number): ChatImage[] {
  const { images, full } = roomForImages(current, incoming, limit)
  if (full) useWindow.setState({ error: full === 'count' ? t('ChatImages.upToImagesPerMessage', { MAX_CHAT_IMAGES: limit }) : t('ChatImages.totalTooLarge') })
  return images
}

// quote: a card over the input, with what the user said about it, rather than text in the input.
// stay: more is being picked on the page, which keeps the focus.
type BrowserContextOptions = { quote?: boolean; note?: string; stay?: boolean }

export async function sendBrowserContextToComposer(host: HostKey, tab: BrowserTab, text: string, images: readonly ChatImage[] = [], options: BrowserContextOptions = {}): Promise<boolean> {
  if (typeof location === 'undefined' || !panelKindFromHash(location.hash)) return insertBrowserContext(host, tab, text, images, options)
  try {
    if (await sendPanelBrowserContext({ tab, text, images: [...images], ...options })) return true
    useWindow.setState({ error: t('PanelWindow.sendFailed') })
  } catch (error) {
    useWindow.setState({ error: error instanceof Error ? error.message : String(error) })
  }
  return false
}

// Only the main renderer owns composers and their pending insertions.
export function insertBrowserContext(host: HostKey, tab: BrowserTab, text: string, images: readonly ChatImage[] = [], { quote, note = '', stay }: BrowserContextOptions = {}): boolean {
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
  insertIntoComposer(key, quote
    ? { text: '', images, quotes: identifyQuotes([{ source: BROWSER_QUOTE, text, note, ...(images[0] ? { image: images[0].id } : {}) }]) }
    : { text, images })
  if (target) {
    const task = Object.values(state.tasks).find((task) => task.conversationId === target)
    if (task && (w.section !== 'tasks' || w.selectedId !== task.id)) selectTask(task.id)
    else if (!task && (w.section !== 'conversations' || w.selectedConversationId !== target || w.overviewOpen)) selectConversation(target)
    if (!stay) focusChatInput(target)
  }
  return true
}

// Once the user is done picking: the input of the chat what they picked went to.
export function focusBrowserComposer(host: HostKey, tab: BrowserTab): void {
  const target = browserConversationTarget(useWindow.getState(), coreOf(host).getState(), tab)
  if (target) focusChatInput(target)
}
