import { describe, expect, it } from 'vitest'
import { PLAN_RUN, PLAN_SAVED, planContinue, planLanguage } from './plan-replies'

describe('plan replies', () => {
  it('follow the plan', () => {
    expect(PLAN_RUN[planLanguage('# 计划\n改 login.ts')]).toBe('按这个计划开始执行。')
    expect(PLAN_RUN[planLanguage('# Plan\nChange login.ts')]).toMatch(/^Start carrying out this plan/)
    for (const reply of [PLAN_RUN, PLAN_SAVED]) expect(planLanguage(reply.en)).toBe('en')
  })

  it('send a plan back in the language of it and of what the user said', () => {
    expect(planContinue('smaller steps', '# Plan')).toBe('Keep planning: smaller steps')
    expect(planContinue(undefined, '# Plan')).toMatch(/^Keep planning: /)
    expect(planContinue('再细一点', '# Plan')).toBe('继续规划：再细一点')
    expect(planContinue(undefined, '# 计划')).toMatch(/^继续规划：/)
  })

  it('distinguishes Japanese, quoted Chinese UI labels, code blocks, and explicit language requests', () => {
    expect(planLanguage('認証フローを修正してテストを追加する')).toBe('en')
    expect(planLanguage('Fix the "重试" button alignment in the toolbar')).toBe('en')
    expect(planLanguage('Fix clicking 「重试」 when offline')).toBe('en')
    expect(planLanguage('修复登录校验\n```ts\nexport function verifyAccessTokenAndRefreshSession() { return true }\n```')).toBe('zh')
    expect(planLanguage('Investigate auth timeout and please reply in Chinese')).toBe('zh')
    expect(planContinue('Please reply in English', '# 计划\n修改登录')).toBe('Keep planning: Please reply in English')
  })
})
