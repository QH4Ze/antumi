import { describe, expect, it } from 'vitest'
import { indexPatchLines, validateReviewComments } from './pull-request-diff'
import type { HostPullFiles } from './pull-request-host'

const PATCH = [
  '@@ -10,4 +10,5 @@ function greet() {',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  '+const c = 4',
  ' return a + b',
  '@@ -30,2 +31,3 @@ function end() {',
  ' return true',
  '+// done',
  '\\ No newline at end of file'
].join('\n')

const files = (truncated = false): HostPullFiles => ({
  files: [
    { filename: 'src/a.ts', previousFilename: null, status: 'modified', additions: 3, deletions: 1, changes: 4, patch: PATCH },
    { filename: 'assets/logo.png', previousFilename: null, status: 'added', additions: 0, deletions: 0, changes: 0, patch: null }
  ],
  truncated
})

describe('pull request diff line validation', () => {
  it('indexes LEFT and RIGHT lines across multiple hunks', () => {
    const index = indexPatchLines(PATCH)
    expect([...index.left.keys()]).toEqual([10, 11, 12, 30])
    expect([...index.right.keys()]).toEqual([10, 11, 12, 13, 31, 32])
    expect(index.right.get(12)?.hunk).toBe(0)
    expect(index.right.get(32)?.hunk).toBe(1)
  })

  it('accepts valid single-line and same-hunk multi-line comments', () => {
    expect(validateReviewComments(files(), [
      { path: 'src/a.ts', side: 'LEFT', line: 11, body: 'old' },
      { path: 'src/a.ts', side: 'RIGHT', startLine: 11, line: 13, body: 'range' },
      { path: 'src/a.ts', side: 'RIGHT', startSide: 'LEFT', startLine: 11, line: 12, body: 'cross-side' },
      { path: 'src/a.ts', side: 'RIGHT', line: 32, body: 'second hunk' }
    ])).toBeNull()
  })

  it('rejects files outside the diff, binary files without patches, and out-of-hunk lines', () => {
    expect(validateReviewComments(files(), [{ path: 'src/other.ts', side: 'RIGHT', line: 1, body: 'x' }])).toMatchObject({ index: 0, reason: 'file-not-in-diff' })
    expect(validateReviewComments(files(true), [{ path: 'src/other.ts', side: 'RIGHT', line: 1, body: 'x' }])).toBeNull()
    expect(validateReviewComments(files(), [{ path: 'assets/logo.png', side: 'RIGHT', line: 1, body: 'x' }])).toMatchObject({ reason: 'no-patch' })
    expect(validateReviewComments(files(), [{ path: 'src/a.ts', side: 'RIGHT', line: 25, body: 'x' }])).toMatchObject({ reason: 'line-not-in-diff' })
  })

  it('rejects inverted or cross-hunk multi-line ranges', () => {
    expect(validateReviewComments(files(), [{ path: 'src/a.ts', side: 'RIGHT', startLine: 13, line: 11, body: 'backwards' }])).toMatchObject({ reason: 'range-invalid' })
    expect(validateReviewComments(files(), [{ path: 'src/a.ts', side: 'RIGHT', startLine: 12, line: 32, body: 'cross hunk' }])).toMatchObject({ reason: 'range-invalid' })
    expect(validateReviewComments(files(), [{ path: 'src/a.ts', side: 'RIGHT', startLine: 99, line: 12, body: 'missing start' }])).toMatchObject({ reason: 'range-invalid' })
  })

  it('handles added files (0,0 hunk) and trailing blank context lines without leading space', () => {
    const added = indexPatchLines('@@ -0,0 +1,2 @@\n+first\n+second')
    expect([...added.left.keys()]).toEqual([])
    expect([...added.right.keys()]).toEqual([1, 2])
    const trailingBlank = indexPatchLines('@@ -1,2 +1,2 @@\n-old\n+new\n')
    expect([...trailingBlank.left.keys()]).toEqual([1, 2])
    expect([...trailingBlank.right.keys()]).toEqual([1, 2])
  })
})
