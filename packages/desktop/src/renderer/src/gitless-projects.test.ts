import { expect, it } from 'vitest'
import { TEST_HOST } from './test-host'
import { gitlessProjects, noteProjectHeads } from './gitless-projects'

const owner = { kind: 'conversation', id: 'c1' } as const
const head = (path: string, branch: string | null) => ({ path, branch, detached: false })

it('knows the projects without git until they have it', () => {
  expect(gitlessProjects(TEST_HOST, owner)).toBeUndefined()
  noteProjectHeads(TEST_HOST, owner, [head('/app', 'main'), head('/notes', null)])
  const known = gitlessProjects(TEST_HOST, owner)
  expect(known).toEqual(['/notes'])
  noteProjectHeads(TEST_HOST, owner, [head('/app', 'dev'), head('/notes', null)])
  expect(gitlessProjects(TEST_HOST, owner)).toBe(known)
  expect(gitlessProjects(TEST_HOST, { kind: 'task', id: 'c1' })).toBeUndefined()
  noteProjectHeads(TEST_HOST, owner, [head('/app', 'dev'), head('/notes', 'main')])
  expect(gitlessProjects(TEST_HOST, owner)).toBeUndefined()
})
