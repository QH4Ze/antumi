import { describe, expect, it } from 'vitest'
import type { Conversation, Task, Terminal } from '@antumi/protocol'
import { describeBlocker } from './blocker-label'

const CONV_ID = '11111111-2222-3333-4444-555555555555'
const STAGE_ID = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff'
const STANDALONE_CONV_ID = '22222222-2222-3333-4444-555555555555'
const TERM_ID = '66666666-7777-8888-9999-000000000000'
const MISSING_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

const tasks = {
  'task-1': { id: 'task-1', title: 'Ship update' } as Task
}
const conversations = {
  [CONV_ID]: { id: CONV_ID, title: 'Debug session', taskId: 'task-1', sessionId: 'sess-1' } as Conversation,
  [STANDALONE_CONV_ID]: { id: STANDALONE_CONV_ID, title: 'Standalone chat', taskId: null, sessionId: 'sess-2' } as Conversation
}
const terminals = [
  { id: TERM_ID, title: 'zsh', sessionId: 'term-sess-1', conversationId: null } as unknown as Terminal
]

describe('describeBlocker', () => {
  it('formats a detached background process with its task and conversation link, without a terminal close target', () => {
    const row = describeBlocker({
      sessionId: 'detached:19462:Sun Dec 27 11:20:05 2026',
      process: {
        pid: 19462,
        startedAt: 'Sun Dec 27 11:20:05 2026',
        command: 'Python',
        owner: `conversation:${CONV_ID}:${STAGE_ID}`
      }
    }, { terminals, conversations, tasks })
    expect(row.label).toContain('Python')
    expect(row.label).toContain('19462')
    expect(row.label).toContain('Ship update')
    expect(row.terminal).toBeUndefined()
    expect(row.conversation?.id).toBe(CONV_ID)

    const standalone = describeBlocker({
      sessionId: 'detached:19465:Sun Dec 27 11:20:05 2026',
      process: {
        pid: 19465,
        startedAt: 'Sun Dec 27 11:20:05 2026',
        command: 'node',
        owner: `conversation:${STANDALONE_CONV_ID}`
      }
    }, { terminals, conversations, tasks })
    expect(standalone.label).toContain('node')
    expect(standalone.label).toContain('19465')
    expect(standalone.label).toContain('Standalone chat')
    expect(standalone.terminal).toBeUndefined()
    expect(standalone.conversation?.id).toBe(STANDALONE_CONV_ID)
  })

  it('formats a detached process owned by a terminal or an archived conversation cleanly', () => {
    const fromTerminal = describeBlocker({
      sessionId: 'detached:19463:Sun Dec 27 11:20:05 2026',
      process: {
        pid: 19463,
        startedAt: 'Sun Dec 27 11:20:05 2026',
        command: 'node',
        owner: `terminal:${TERM_ID}`
      }
    }, { terminals, conversations, tasks })
    expect(fromTerminal.label).toContain('node')
    expect(fromTerminal.label).toContain('19463')
    expect(fromTerminal.label).toContain('zsh')
    expect(fromTerminal.terminal).toBeUndefined()
    expect(fromTerminal.conversation).toBeUndefined()

    const orphan = describeBlocker({
      sessionId: 'detached:19464:Sun Dec 27 11:20:05 2026',
      process: {
        pid: 19464,
        startedAt: 'Sun Dec 27 11:20:05 2026',
        command: 'worker',
        owner: `conversation:${MISSING_ID}`
      }
    }, { terminals, conversations, tasks })
    expect(orphan.label).toContain('worker')
    expect(orphan.label).toContain('19464')
    expect(orphan.label).not.toContain('·')
  })
})
