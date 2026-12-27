import { describe, expect, it } from 'vitest'
import { PluginCommandArgs } from '@antumi/protocol'
import { pluginDraft } from './plugin-draft'

describe('what a plugin is given of a draft', () => {
  it('names first the agent the message goes to, on its provider, then the others here', () => {
    expect(pluginDraft('fix it', [], { agent: 'codex', modelProvider: 'p1' }, ['claude', 'codex']))
      .toEqual({ text: 'fix it', agents: [{ agent: 'codex', modelProvider: 'p1' }, { agent: 'claude' }] })
  })

  it('cuts the quotes to what core takes', () => {
    const quotes = Array.from({ length: 12 }, () => ({ text: 'x'.repeat(5000), note: 'n'.repeat(900) }))
    const draft = pluginDraft('fix it', quotes, { agent: 'claude', modelProvider: null }, ['claude'])
    expect(draft.quotes).toHaveLength(10)
    expect(PluginCommandArgs.safeParse({ draft }).success).toBe(true)
  })
})
