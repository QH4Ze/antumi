import { container } from './test-dom'
import { act, createElement, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'
import type { PluginCommandResult } from '@antumi/protocol'
import type { MentionedText } from './chat-mentions'
import { HostScope } from './host-scope'
import { setLocale } from './i18n'
import { usePluginCommandRuns } from './plugin-command-run'
import { runWithDraft, usePluginDraft, type PluginDraftHandle } from './plugin-draft'
import { connected, fakeCore, HERE } from './test-two-hosts'

vi.stubGlobal('requestAnimationFrame', () => 0)

const ref = { pluginId: 'acme.pen', command: 'polish', title: 'Polish' }
const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
let root: Root | null = null
let asked: unknown[] = []
let answer: (result: PluginCommandResult) => void = () => {}
let shown: { value: MentionedText; draft: PluginDraftHandle; type(text: string): void }

function Composer({ composer, start }: { composer: string | null; start: MentionedText }) {
  const [value, setValue] = useState(start)
  const input = useRef<EditorView | null>(null)
  const draft = usePluginDraft({ composer, value, setValue, input, agent: 'claude', modelProvider: 'p1', disabled: false })
  shown = { value, draft, type: (text) => act(() => setValue({ text, mentions: [] })) }
  return null
}
async function show(start: MentionedText, composer: string | null = 'c1') {
  root = createRoot(container().element)
  act(() => root?.render(createElement(HostScope, { host: HERE }, createElement(Composer, { composer, start }))))
  await settled()
}
const start = async (composer: string | null = 'c1') => { act(() => runWithDraft(composer, ref)); await settled() }
const finish = async (result: PluginCommandResult) => { answer(result); await settled() }

beforeEach(() => {
  setLocale('en')
  asked = []
  usePluginCommandRuns.setState({ running: {}, byInput: {}, notice: null })
  connected(HERE, { rpc: fakeCore({ 'plugins.command': (params: unknown) => { asked.push(params); return new Promise<PluginCommandResult>((resolve) => { answer = resolve }) } }, ['plugin-commands']).rpc })
})
afterEach(() => { act(() => root?.unmount()); root = null })

describe('a plugin command that reads the draft', () => {
  it('is given what is written, and its answer goes in the input with a way back', async () => {
    const file = { kind: 'file' as const, path: '/p/a.ts', relative: 'a.ts' }
    const before: MentionedText = { text: '/review fix a.ts', mentions: [{ start: 12, end: 16, target: file }] }
    await show(before)
    await start()
    expect(asked).toEqual([expect.objectContaining({ id: 'acme.pen', command: 'polish', args: { target: { kind: 'conversation', id: 'c1' }, draft: { text: 'fix ⟦1:a.ts⟧', agents: expect.arrayContaining([{ agent: 'claude', modelProvider: 'p1' }]) } } })])
    // Said by the input while it runs, not over it too.
    expect(shown.draft.running).toBe('Polish')
    expect(Object.keys(usePluginCommandRuns.getState().byInput)).toEqual(Object.keys(usePluginCommandRuns.getState().running))
    await finish({ draft: 'Repair ⟦1:a.ts⟧ now' })
    expect(shown.draft.running).toBeNull()
    expect(usePluginCommandRuns.getState()).toMatchObject({ running: {}, byInput: {} })
    expect(shown.value).toEqual({ text: '/review Repair a.ts now', mentions: [{ start: 15, end: 19, target: file }] })
    expect(shown.draft.said).toBe('“Polish” rewrote your message')
    expect(usePluginCommandRuns.getState().notice).toBeNull()
    act(() => shown.draft.restore())
    expect(shown.value).toEqual(before)
    expect(shown.draft.said).toBeNull()
  })

  it('leaves alone what was changed meanwhile, and offers no way back once it is edited', async () => {
    await show({ text: 'fix it', mentions: [] })
    await start()
    shown.type('fix it all')
    await finish({ draft: 'Repair it' })
    expect(shown.value.text).toBe('fix it all')
    await start()
    await finish({ draft: 'Repair it all', notice: 'Tidied' })
    expect(shown.draft.said).toBe('Tidied')
    shown.type('Repair it all, please')
    expect(shown.draft.said).toBeNull()
  })

  it('asks for something to be written first, and keeps an answer without a draft as any command\'s', async () => {
    await show({ text: '', mentions: [] }, null)
    await start(null)
    expect(asked).toEqual([])
    expect(shown.draft.notice?.text).toBe('Write something first, then use “Polish”.')
    shown.type('fix it')
    await start(null)
    expect(asked).toEqual([expect.objectContaining({ args: { draft: expect.objectContaining({ text: 'fix it' }) } })])
    await finish({ notice: 'Nothing to do' })
    expect(shown.value.text).toBe('fix it')
    expect(usePluginCommandRuns.getState().notice?.text).toBe('Nothing to do')
  })

  it('goes only to the composer it was started beside', async () => {
    await show({ text: 'fix it', mentions: [] })
    await start('c2')
    await start(null)
    expect(asked).toEqual([])
  })
})
