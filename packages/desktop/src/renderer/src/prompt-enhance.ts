import type { RefObject } from 'react'
import type { EditorView } from '@codemirror/view'
import { MAX_ENHANCE_NOTE, MAX_ENHANCE_QUOTE, MAX_ENHANCE_QUOTES, MAX_ENHANCE_TEXT, PROMPT_REFERENCE, promptReference, type AgentKind } from '@antumi/protocol'
import { draftAskers, draftFailure } from './agent-profile-drafting'
import { mentionLabel, type Mention, type MentionedText } from './chat-mentions'
import type { ChatQuote } from './chat-quotes'
import { useCore, useHostKey } from './core-store'
import { useDraftRewrite } from './draft-rewrite'
import { hostPlace } from './host-place'
import { t } from './i18n'
import { useInstalledAgents } from './installed-agents'
import { useHostPreferences } from './host-preferences'
import { usePreferences } from './preferences'
import { coreOf } from './hosts'

// What of the input is rewritten: a slash command it opens with stays as typed, and each mention
// goes as a numbered mark, to be put back where the model leaves it.
export type EnhanceSource = { lead: string; text: string; mentions: readonly Mention[] }

export function enhanceSource(value: MentionedText): EnhanceSource | null {
  const typed = /^\s*\/[^\s/]+(?:\s+|$)/.exec(value.text)?.[0] ?? ''
  const mentions = [...value.mentions].sort((a, b) => a.start - b.start)
  const lead = mentions.some((mention) => mention.start < typed.length) ? '' : typed
  let text = ''
  let at = lead.length
  mentions.forEach((mention, index) => {
    text += value.text.slice(at, mention.start) + promptReference(index + 1, mentionLabel(mention.target))
    at = mention.end
  })
  text = (text + value.text.slice(at)).trim()
  // Mentions alone say nothing to rewrite.
  return text.replace(PROMPT_REFERENCE, '').trim() ? { lead, text, mentions } : null
}

// The input with the answer in it. A mention the model repeats is a mention once and its name
// after; one it dropped goes at the end, as losing what the user pointed at is worse.
export function enhancedValue(source: EnhanceSource, answer: string): MentionedText {
  let text = source.lead
  let at = 0
  const placed = new Set<number>()
  const mentions: Mention[] = []
  const place = (index: number, mention: Mention) => {
    const label = mentionLabel(mention.target)
    if (!placed.has(index)) mentions.push({ ...mention, start: text.length, end: text.length + label.length })
    placed.add(index)
    text += label
  }
  for (const match of answer.matchAll(PROMPT_REFERENCE)) {
    const index = Number(match[1]) - 1
    const mention = source.mentions[index]
    if (!mention) continue
    text += answer.slice(at, match.index)
    place(index, mention)
    at = match.index + match[0].length
  }
  text += answer.slice(at)
  source.mentions.forEach((mention, index) => {
    if (placed.has(index)) return
    if (!/\s$/.test(text)) text += ' '
    place(index, mention)
  })
  return { text, mentions }
}

export function enhanceQuotes(quotes: readonly Pick<ChatQuote, 'text' | 'note'>[]) {
  return quotes.slice(0, MAX_ENHANCE_QUOTES).map(({ text, note }) => ({
    text: text.length > MAX_ENHANCE_QUOTE ? `${text.slice(0, MAX_ENHANCE_QUOTE - 1)}…` : text,
    note: note.slice(0, MAX_ENHANCE_NOTE)
  }))
}

export function usePromptEnhanceSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('prompt-enhance') ?? false)
}

// Has a small model rewrite what the input holds.
export function usePromptEnhance({ value, setValue, input, agent, modelProvider, conversationId, quotes = [], disabled }: {
  value: MentionedText
  setValue: (value: MentionedText) => void
  input: RefObject<EditorView | null>
  agent: AgentKind | null
  modelProvider: string | null
  conversationId?: string
  // Quoted with the message: read for what it refers to, left as they are.
  quotes?: readonly ChatQuote[]
  disabled: boolean
}) {
  const host = useHostKey()
  const shown = usePreferences((state) => state.promptEnhance)
  const visible = usePromptEnhanceSupported() && shown && agent !== null
  const installed = useInstalledAgents()
  const quickModels = useHostPreferences((state) => state.quickModels)
  const { asking, undoable, notice, say, cancel, ask, restore } = useDraftRewrite({ value, setValue, input, unchanged: () => t('PromptEnhance.unchanged') })
  const enhance = () => {
    const { rpc } = coreOf(host).getState()
    const source = enhanceSource(value)
    const requirements = usePreferences.getState().promptEnhanceRequirements.trim()
    if (!rpc || !agent || !source || disabled) return
    void ask(async () => {
      try {
        const answer = await rpc.call('prompts.enhance', {
          text: source.text,
          agents: draftAskers({ agent, modelProvider }, installed, quickModels),
          ...(conversationId ? { conversationId } : {}),
          ...(requirements ? { requirements } : {}),
          ...(quotes.length ? { quotes: enhanceQuotes(quotes) } : {})
        })
        return { value: enhancedValue(source, answer.text) }
      } catch (error) {
        const failure = draftFailure(error)
        return { notice: { tone: 'warning', text: failure.unsupported ? t('PromptEnhance.unsupported', hostPlace(host)) : t('PromptEnhance.failed', { detail: failure.detail }) } }
      }
    })
  }
  const source = visible && !undoable ? enhanceSource(value) : null
  const tooLong = !asking && source !== null && source.text.length > MAX_ENHANCE_TEXT
  return {
    visible,
    tooLong,
    phase: asking ? 'busy' as const : undoable ? 'enhanced' as const : 'idle' as const,
    disabled: disabled || (!asking && !undoable && (source === null || tooLong)),
    notice,
    dismiss: () => say(null),
    press: () => {
      if (asking) cancel()
      else if (undoable) restore()
      else enhance()
    }
  }
}

export type PromptEnhanceHandle = ReturnType<typeof usePromptEnhance>
