import { describe, expect, it } from 'vitest'
import { codeReviewKey, parseCodeReviewFindings, parseCodeReviewUrl, stripCodeReviewFindingsBlocks } from './code-review'

describe('code-review protocol helpers', () => {
  it('normalizes code review key', () => {
    expect(codeReviewKey({ host: 'github', owner: 'QH4Ze', name: 'Antumi' }, 753)).toBe('github:qh4ze/antumi#753')
  })

  it('parses github pull request urls', () => {
    expect(parseCodeReviewUrl('https://github.com/QH4Ze/antumi/pull/753')).toEqual({
      repo: { host: 'github', owner: 'QH4Ze', name: 'antumi' },
      number: 753
    })
    expect(parseCodeReviewUrl('https://github.com/QH4Ze/antumi/pull/753/files#diff-123')).toEqual({
      repo: { host: 'github', owner: 'QH4Ze', name: 'antumi' },
      number: 753
    })
    expect(parseCodeReviewUrl('https://github.com/QH4Ze/antumi/issues/753')).toBeNull()
    expect(parseCodeReviewUrl('not a url')).toBeNull()
  })

  it('extracts valid review findings and strips blocks', () => {
    const text = [
      '总结如下：',
      '```review-findings',
      JSON.stringify([
        { path: 'src/a.ts', line: 12, severity: 'high', title: '空指针风险', comment: '需要判断 null' },
        { path: '', line: -1 }
      ]),
      '```',
      '```review-findings',
      '{broken json',
      '```'
    ].join('\n')
    expect(parseCodeReviewFindings(text)).toEqual([
      { path: 'src/a.ts', line: 12, side: 'RIGHT', severity: 'high', title: '空指针风险', comment: '需要判断 null' }
    ])
    expect(stripCodeReviewFindingsBlocks(text)).toBe('总结如下：')
  })
})
