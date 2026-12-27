import { useEffect, useState, type RefObject } from 'react'
import type { EditorView } from '@codemirror/view'
import { create } from 'zustand'
import { MAX_PLUGIN_DRAFT_QUOTES, PLUGIN_DRAFT_NOTE_MAX, PLUGIN_DRAFT_QUOTE_MAX, PLUGIN_DRAFT_TEXT_MAX, type AgentKind, type PluginDraft } from '@antumi/protocol'
import { draftAskers } from './agent-profile-drafting'
import type { MentionedText } from './chat-mentions'
import type { ChatQuote } from './chat-quotes'
import { useHostKey } from './core-store'
import { useDraftRewrite } from './draft-rewrite'
import { t } from './i18n'
import { useInstalledAgents } from './installed-agents'
import { runPluginCommand, type CommandRef } from './plugin-command-run'
import { enhancedValue, enhanceSource } from './prompt-enhance'

// A plugin command that reads the draft, for the composer it was started beside to run: it alone
// knows what is written there. By conversation, null for a new one's.
type Composer = string | null
const keyOf = (composer: Composer) => composer === null ? 'new-conversation' : `conversation:${composer}`
const EMPTY: readonly CommandRef[] = []
const useRuns = create<Record<string, readonly CommandRef[]>>(() => ({}))

export function runWithDraft(composer: Composer, ref: CommandRef): void {
  const key = keyOf(composer)
  useRuns.setState((state) => ({ [key]: [...(state[key] ?? EMPTY), ref] }))
}

const cut = (text: string, most: number) => text.length > most ? `${text.slice(0, most - 1)}…` : text

// What the plugin is given of a draft: whom to ask starts with the agent the message goes to.
export function pluginDraft(text: string, quotes: readonly Pick<ChatQuote, 'text' | 'note'>[], to: { agent: AgentKind; modelProvider: string | null }, installed: readonly AgentKind[]): PluginDraft {
  return {
    text,
    ...(quotes.length > 0 ? { quotes: quotes.slice(0, MAX_PLUGIN_DRAFT_QUOTES).map((quote) => ({ text: cut(quote.text, PLUGIN_DRAFT_QUOTE_MAX), note: quote.note.slice(0, PLUGIN_DRAFT_NOTE_MAX) })) } : {}),
    agents: draftAskers(to, installed, {}).map(({ agent, modelProvider }) => ({ agent, ...(modelProvider ? { modelProvider } : {}) }))
  }
}

// Runs the draft commands started beside a composer, and puts what they answer in its input.
export function usePluginDraft({ composer, value, setValue, input, agent, modelProvider, quotes = [], disabled }: {
  composer: Composer
  value: MentionedText
  setValue: (value: MentionedText) => void
  input: RefObject<EditorView | null>
  agent: AgentKind | null
  modelProvider: string | null
  quotes?: readonly ChatQuote[]
  disabled: boolean
}) {
  const host = useHostKey()
  const installed = useInstalledAgents()
  const [title, setTitle] = useState('')
  const { asking, undoable, said, notice, say, ask, restore, keep } = useDraftRewrite({ value, setValue, input, unchanged: () => t('PluginDraft.unchanged') })
  const run = (ref: CommandRef) => {
    if (disabled || !agent) return
    const source = enhanceSource(value)
    if (!source) { say({ tone: 'info', text: t('PluginDraft.empty', { title: ref.title }) }); return }
    if (source.text.length > PLUGIN_DRAFT_TEXT_MAX) { say({ tone: 'warning', text: t('PluginDraft.tooLong', { title: ref.title, max: PLUGIN_DRAFT_TEXT_MAX }) }); return }
    setTitle(ref.title)
    void ask(async () => {
      const result = await runPluginCommand(host, ref, {
        ...(composer === null ? {} : { target: { kind: 'conversation', id: composer } }),
        draft: pluginDraft(source.text, quotes, { agent, modelProvider }, installed)
      })
      if (!result?.draft) return { notice: null }
      return { value: enhancedValue(source, result.draft), said: result.notice?.trim() || t('PluginDraft.rewritten', { title: ref.title }) }
    })
  }
  const key = keyOf(composer)
  const pending = useRuns((state) => state[key] ?? EMPTY)
  useEffect(() => {
    if (!pending.length) return
    useRuns.setState({ [key]: EMPTY })
    for (const ref of pending) run(ref)
  })
  return { running: asking ? title : null, said: undoable ? said : null, notice, restore, dismiss: () => { say(null); keep() } }
}

export type PluginDraftHandle = ReturnType<typeof usePluginDraft>
