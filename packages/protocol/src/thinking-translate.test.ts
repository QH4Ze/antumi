import { describe, expect, it } from 'vitest'
import { CORE_FEATURES, isRpcMethod, isRpcNotificationName, rpcNotificationSchemas, rpcSchemas } from './rpc'
import { maskCustomPrompt, maskSecretKey, ThinkingTranslateSettings } from './thinking-translate'
import { alignBilingualParagraphs, needsThinkingTranslation, protectToolSummary, restoreProtected, shouldSkipSessionTitle } from './thinking-translate-protect'

describe('thinking-translate protocol', () => {
  it('registers feature flag and RPC schemas', () => {
    expect(CORE_FEATURES).toContain('thinking-translate')
    expect(isRpcMethod('thinkingTranslate.getSettings')).toBe(true)
    expect(isRpcMethod('thinkingTranslate.translate')).toBe(true)
    expect(isRpcMethod('thinkingTranslate.translateBatch')).toBe(true)
    expect(isRpcMethod('thinkingTranslate.diagnose')).toBe(true)
    expect(isRpcNotificationName('thinkingTranslate.settingsChanged')).toBe(true)
    expect(isRpcNotificationName('thinkingTranslate.chunk')).toBe(true)
    expect(rpcSchemas['thinkingTranslate.getSettings'].params.parse({})).toEqual({})
    expect(rpcNotificationSchemas['thinkingTranslate.chunk'].parse({ requestId: 'r1', delta: '你', text: '你' })).toEqual({ requestId: 'r1', delta: '你', text: '你' })
  })

  it('fills sensible defaults and masks secrets', () => {
    const parsed = ThinkingTranslateSettings.parse({})
    expect(parsed.mode).toBe('off')
    expect(parsed.aiSource).toBe('small-model')
    expect(parsed.trigger).toBe('on-finish')
    expect(parsed.layout).toBe('immersive')
    expect(parsed.style).toBe('concise')
    expect(maskSecretKey('sk-1234567890VnBY')).toBe('sk-••••VnBY')
    expect(maskSecretKey('short')).toBe('••••')
    expect(maskCustomPrompt('Keep it short and clear for engineers')).toBe('Keep i••••eers')
    expect(maskCustomPrompt('简短输出')).toBe('4')
  })

  it('detects whether translation is needed', () => {
    expect(needsThinkingTranslation('Let me inspect the configuration and verify the handler.', 'zh-CN')).toBe(true)
    expect(needsThinkingTranslation('让我先检查配置文件并核实处理器逻辑。', 'zh-CN')).toBe(false)
    expect(needsThinkingTranslation('让我先检查配置文件并核实处理器逻辑。', 'en')).toBe(true)
    expect(needsThinkingTranslation('ok', 'zh-CN')).toBe(false)
  })

  it('protects paths, line numbers, exit codes, and flags in tool summaries', () => {
    const original = 'Checking errors in packages/core/src/main.ts:45-60 with --strict and exit code 1 for `runQuick`'
    const masked = protectToolSummary(original)
    expect(masked.translatable).toBe(true)
    expect(masked.tokens).toContain('packages/core/src/main.ts:45-60')
    expect(masked.tokens).toContain('--strict')
    expect(masked.tokens).toContain('exit code 1')
    expect(masked.tokens).toContain('`runQuick`')
    const fakeTranslated = masked.masked.replace('Checking errors in', '正在检查错误').replace('with', '使用').replace('and', '且').replace('for', '针对')
    expect(restoreProtected(fakeTranslated, masked.tokens, original)).toContain('packages/core/src/main.ts:45-60')
    expect(restoreProtected(fakeTranslated, masked.tokens, original)).toContain('exit code 1')
    expect(restoreProtected('模型吞掉了占位符', masked.tokens, original)).toBe(original)
  })

  it('skips non-translatable titles and aligns bilingual paragraphs', () => {
    expect(shouldSkipSessionTitle('2026-12-23 20:00:00', 'zh-CN')).toBe(true)
    expect(shouldSkipSessionTitle('C:\\Users\\demo\\project', 'zh-CN')).toBe(true)
    expect(shouldSkipSessionTitle('main.ts', 'zh-CN')).toBe(true)
    expect(shouldSkipSessionTitle('修复登录超时问题', 'zh-CN')).toBe(true)
    expect(shouldSkipSessionTitle('Fix login timeout when retrying', 'zh-CN')).toBe(false)
    expect(alignBilingualParagraphs('First para.\n\nSecond para.', '第一段。\n\n第二段。')).toEqual([
      { source: 'First para.', translated: '第一段。' },
      { source: 'Second para.', translated: '第二段。' }
    ])
    expect(alignBilingualParagraphs('A\n\nB', '合并为一段')).toEqual([{ source: 'A\n\nB', translated: '合并为一段' }])
  })
})
