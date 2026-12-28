import { describe, expect, it } from 'vitest'
import { DELIVERED_RESULT_LIMIT, deliveredResult } from './delivered-result'

describe('deliveredResult', () => {
  it('keeps a result within the limit whole', () => {
    const result = 'x'.repeat(DELIVERED_RESULT_LIMIT)
    expect(deliveredResult(result, 'status_tool')).toBe(result)
    expect(deliveredResult(null, 'status_tool')).toBeNull()
  })

  it('cuts a long result, says how much there was and which tool returns the whole one', () => {
    const result = `${'a'.repeat(DELIVERED_RESULT_LIMIT - 10)}${'TAIL'.repeat(10)}`
    const shown = deliveredResult(result, 'status_tool')!
    expect(shown.length).toBe(DELIVERED_RESULT_LIMIT)
    expect(shown.startsWith('a')).toBe(true)
    expect(shown.endsWith(`\n…（已截断，共 ${result.length} 字，完整结果用 status_tool 查看）`)).toBe(true)
    expect(shown).not.toContain('TAIL')
  })
})
