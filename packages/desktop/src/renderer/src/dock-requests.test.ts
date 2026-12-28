import type { ChatItem } from '@antumi/protocol'
import { describe, expect, it } from 'vitest'
import { dockRequests } from './dock-requests'

type Request = Extract<ChatItem, { kind: 'approval' | 'question' }>
const approvalOf = (requestId: string, tool: string): Request => ({ stageId: 's1', revision: 1, at: 1, id: `a:${requestId}`, kind: 'approval', requestId, tool, title: tool, detail: null, toolItemId: null, decisions: ['allow', 'deny'], resolution: null })

const left: Request = { stageId: 's1', revision: 1, at: 1, id: 'q:1', kind: 'question', requestId: 'ask-user:1', questions: [], answers: null, resolution: null }
const approval = approvalOf('req-1', 'Bash')
const plan = approvalOf('plan:p1', 'plan')

describe('dockRequests', () => {
  it.each<[string, Request[], boolean, Request[], boolean]>([
    ['an approval, its agent running', [approval], true, [approval], true],
    ['an approval, its agent gone', [approval], false, [], false],
    ['a question left for the user', [left], true, [left], false],
    ['one left by an agent that has gone', [left], false, [left], false],
    ['both', [left, approval], true, [left, approval], true],
    ['a plan waiting on the user', [plan], true, [plan], true],
    ['a plan waiting, and what the turn asks', [plan, approval], true, [approval, plan], true]
  ])('%s', (_name, pending, running, shown, holdsComposer) => {
    expect(dockRequests(pending, running, running ? 'awaiting' : null)).toEqual({ shown, holdsComposer })
  })

  it('sets a waiting plan aside while another turn runs, leaving the composer', () => {
    expect(dockRequests([plan], true, 'running')).toEqual({ shown: [], holdsComposer: false })
  })

  it('hides a waiting plan while another turn awaits tool approval and restores it once actionable', () => {
    expect(dockRequests([plan, approval], true, 'awaiting', false)).toEqual({ shown: [approval], holdsComposer: true })
    expect(dockRequests([plan], true, 'awaiting', true)).toEqual({ shown: [plan], holdsComposer: true })
  })

  it('offers a plan its own turn waits on, which core says nothing of', () => {
    expect(dockRequests([plan], true, 'awaiting', undefined)).toEqual({ shown: [plan], holdsComposer: true })
  })
})
