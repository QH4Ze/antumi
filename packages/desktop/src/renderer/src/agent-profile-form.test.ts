import { afterEach, describe, expect, it } from 'vitest'
import type { AgentProfileFields } from '@antumi/protocol'
import { dispatchesToNobody, helpSummary, runtimeSummary, withCapability } from './agent-profile-form'
import { setLocale } from './i18n'

afterEach(() => setLocale('zh-CN'))

describe('the agent form', () => {
  it('sums up the tool, the model or its default, and how it asks', () => {
    expect(runtimeSummary({ agent: 'Claude Code', model: null, asking: '执行时按会话设置询问' })).toBe('用 Claude Code · 默认模型 · 执行时按会话设置询问')
    expect(runtimeSummary({ agent: 'Codex', model: 'GPT-5', asking: null })).toBe('用 Codex · GPT-5')
    setLocale('en')
    expect(runtimeSummary({ agent: 'Codex', model: '', asking: null })).toBe('On Codex · Default model')
  })

  it('warns of dispatching only with no agent or team to dispatch to', () => {
    expect(dispatchesToNobody(true, { agents: 0, teams: 0 })).toBe(true)
    expect(dispatchesToNobody(true, { agents: 1, teams: 0 })).toBe(false)
    expect(dispatchesToNobody(true, { agents: 0, teams: 2 })).toBe(false)
    expect(dispatchesToNobody(false, { agents: 0, teams: 0 })).toBe(false)
  })

  it('says who it can turn to for help, or that no one was chosen', () => {
    const alone = { agents: 0, teams: 0, coordinating: false, away: false }
    expect(helpSummary(alone)).toBeNull()
    expect(helpSummary({ ...alone, agents: 3, teams: 1 })).toBe('3 个智能体 · 1 个团队')
    expect(helpSummary({ ...alone, agents: 1, away: true })).toBe('1 个智能体 · 我不在时也可以')
    expect(helpSummary({ ...alone, away: true })).toBe('还没选人 · 我不在时也可以')
    expect(helpSummary({ ...alone, coordinating: true })).toBe('只分派给别人 · 还没选人')
    expect(helpSummary({ ...alone, coordinating: true, teams: 2 })).toBe('只分派给别人 · 2 个团队')
  })

  it('drops the mode it was held to when it comes to only read', () => {
    const fields: AgentProfileFields = { name: 'A', agent: 'claude', capability: 'develop', delegationMode: 'acceptEdits', permissions: { mode: 'acceptEdits' } }
    expect(withCapability(fields, 'readOnly', true)).toMatchObject({ capability: 'readOnly', delegationMode: null, permissions: null })
    expect(withCapability(fields, 'readOnly', false)).toMatchObject({ capability: 'readOnly', delegationMode: null, permissions: { mode: 'acceptEdits' } })
    expect(withCapability({ ...fields, capability: 'readOnly' }, 'develop', true)).toMatchObject({ capability: 'develop', delegationMode: 'acceptEdits' })
  })
})
