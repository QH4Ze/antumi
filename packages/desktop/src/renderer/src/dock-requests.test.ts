import { describe, expect, it } from 'vitest'
import { dockRequests } from './dock-requests'

const left = { requestId: 'ask-user:1' }
const approval = { requestId: 'req-1' }

describe('dockRequests', () => {
  it.each([
    ['an approval, its agent running', [approval], true, [approval], true],
    ['an approval, its agent gone', [approval], false, [], false],
    ['a question left for the user', [left], true, [left], false],
    ['one left by an agent that has gone', [left], false, [left], false],
    ['both', [left, approval], true, [left, approval], true]
  ])('%s', (_name, pending, running, shown, holdsComposer) => {
    expect(dockRequests(pending, running)).toEqual({ shown, holdsComposer })
  })
})
