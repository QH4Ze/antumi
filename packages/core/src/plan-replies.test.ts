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

  it.each([
    ['修复登录超时，提交信息用英文', 'zh'],
    ['修复 packages/desktop/src/renderer/src/components/ChatPlan.tsx', 'zh'],
    ['修复登录校验\n```ts\nexport function verifyAccessToken() { return true }\n```', 'zh'],
    ['修复日文「の」的显示', 'zh'],
    ['“重试”', 'zh'],
    ['認証処理の修正', 'en'],
    ['Fix the "重试" button', 'en'],
    ['Fix clicking 「重试」 when offline', 'en'],
    ["Don't show '重试' twice", 'en'],
    ['Rename the label\n```ts\nconst label = 重试\n```', 'en'],
    ['Open https://example.com/a and check `重试`', 'en']
  ])('reads the language a text is written in, not what it quotes: %s', (text, language) => {
    expect(planLanguage(text)).toBe(language)
  })

  it('reads a title of Han alone with the Japanese under it', () => {
    expect(planLanguage('認証処理修正', 'トークン期限切れ時のリトライを追加する')).toBe('en')
  })

  it('keep to a Chinese plan whatever the user answers in', () => {
    expect(planContinue('LGTM, use redis', '# 计划\n修改登录')).toBe('继续规划：LGTM, use redis')
  })
})
