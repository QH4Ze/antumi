import { describe, expect, it, vi } from 'vitest'
import { gitShortfall, projectConfigDisabled, taskGitCheck } from './git-requirement'

vi.mock('./core-store', () => ({ useCore: () => undefined, useStartBranchSupported: () => false }))

describe('what git a choice of projects lacks', () => {
  it('says nothing without projects, and missing git before any project', () => {
    expect(gitShortfall([], true, new Set())).toBeNull()
    expect(gitShortfall(['/a'], true, new Set(['/a']))).toBe('git-missing')
    expect(gitShortfall(['/a', '/b'], false, new Set(['/b']))).toBe('not-git')
    expect(gitShortfall(['/a'], false, new Set(['/b']))).toBeNull()
  })

  it('lets a sole plain folder run a task in place but blocks it among several', () => {
    expect(taskGitCheck(['/a'], false, new Set(['/a']))).toEqual({ shortfall: 'not-git', blocks: false })
    expect(taskGitCheck(['/a'], true, new Set())).toEqual({ shortfall: 'git-missing', blocks: false })
    expect(taskGitCheck(['/a', '/b'], false, new Set(['/a']))).toEqual({ shortfall: 'not-git', blocks: true })
    expect(taskGitCheck(['/a', '/b'], true, new Set())).toEqual({ shortfall: 'git-missing', blocks: true })
    expect(taskGitCheck(['/a', '/b'], false, new Set())).toBeNull()
  })

  it('disables project configuration while checking or when git is unavailable', () => {
    expect(projectConfigDisabled(null, true)).toBe(true)
    expect(projectConfigDisabled('not-git', false)).toBe(true)
    expect(projectConfigDisabled('git-missing', false)).toBe(true)
    expect(projectConfigDisabled(null, false)).toBe(false)
  })
})
