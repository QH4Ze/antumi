import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttachmentStore } from './attachment-store'
import type { HeldCall } from './chat-driver'
import { ChatHost, type ChatSink, type ChatStage } from './chat-host'
import { ChatLog } from './chat-log'
import { fakeChatDaemon } from './fake-chat-agent'
import type { ToolVerdict } from './plugin-before-tool'

const STAGE: ChatStage = { conversationId: 'c1', stageId: 's1', agent: 'claude', options: { cwd: '/work/repo', extraDirs: [], resume: null, watchedTools: ['command'] } }
const REFUSED = { plugin: 'acme.guard', name: 'Guard', text: 'No pushes.' }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const call = (id: string, name: string, input: unknown) => ({ type: 'assistant', message: { id: `msg_${id}`, content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }] }, parent_tool_use_id: null })
// As Claude Code 2.1.354 sends it.
const hook = (id: string, tool_name = 'Bash', tool_input: unknown = { command: 'git push' }) => ({
  type: 'control_request', request_id: id, flush: true,
  request: { subtype: 'hook_callback', callback_id: 'antumi-before-tool', tool_use_id: `toolu_${id}`, input: { session_id: 'x', transcript_path: '/h/x.jsonl', cwd: '/work/repo', permission_mode: 'bypassPermissions', hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: `toolu_${id}` } }
})
const answer = (id: string, response: unknown) => ({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })

describe('calls Claude Code holds for the plugins', () => {
  let root: string
  let daemon: ReturnType<typeof fakeChatDaemon>
  let held: HeldCall[]
  // What the next held call gets: nobody asked, or a verdict to come.
  let ask: () => Promise<ToolVerdict> | null
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-held-'))
    mkdirSync(path.join(root, 'attachments'))
    daemon = fakeChatDaemon()
    held = []
    ask = () => null
  })
  afterEach(() => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }) })

  const sink: ChatSink = { items: () => {}, delta: () => {}, messages: () => {}, provider: () => {}, activity: () => {}, offset: () => {}, usage: () => {}, held: (_stage, each) => { held.push(each); return ask() } }
  const connect = async (sessionId: string) => {
    const host = new ChatHost(daemon, root, new AttachmentStore(path.join(root, 'attachments')), sink)
    daemon.deliver = (event) => {
      if (event.event === 'data') host.handleData(event.sessionId, event.offset, event.data)
      if (event.event === 'exit') host.handleExit(event.sessionId, event.exitCode)
    }
    await host.open(STAGE, sessionId, 0, false)
    return host
  }
  const started = async () => {
    const { sessionId } = await daemon.request('spawnPipe', { command: 'claude', args: [], cwd: '/work/repo', env: {} })
    const host = await connect(sessionId)
    await settle()
    daemon.reply = () => {}
    await host.send('c1', 'release it')
    return { host, sessionId }
  }
  const answers = (sessionId: string) => daemon.written(sessionId).filter((frame) => JSON.stringify(frame).includes('"control_response"'))
  const cards = (host: ChatHost) => host.items(STAGE).flatMap((item) => item.kind === 'approval' ? [item] : [])

  it('lets one go at once with nobody to ask, or where asking fails', async () => {
    const { host, sessionId } = await started()
    daemon.emit(sessionId, hook('h1'))
    expect(answers(sessionId)).toEqual([answer('h1', {})])
    expect(held).toEqual([{ requestId: 'h1', toolItemId: 't:toolu_h1', tool: 'Bash', title: 'git push', input: { command: 'git push' } }])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ask = () => { throw new Error('broken') }
    daemon.emit(sessionId, hook('h2'))
    ask = () => Promise.reject(new Error('broken'))
    daemon.emit(sessionId, hook('h3'))
    await settle()
    expect(answers(sessionId).slice(1)).toEqual([answer('h2', {}), answer('h3', {})])
    expect(cards(host)).toEqual([])
  })

  it('refuses one with the reason, shown on a request of its own that waits on nobody, in a replay too', async () => {
    const { host, sessionId } = await started()
    let say = (_verdict: ToolVerdict) => {}
    ask = () => new Promise((resolve) => { say = resolve })
    daemon.emit(sessionId, call('h1', 'Bash', { command: 'git push' }))
    daemon.emit(sessionId, hook('h1'))
    daemon.emit(sessionId, { type: 'keep_alive' })
    await settle()
    // Held: the turn runs on, nothing waits on the user, and more output does not ask again.
    expect(host.activity('c1')).toBe('running')
    expect(host.request('c1')).toBeNull()
    expect(held).toHaveLength(1)
    expect(answers(sessionId)).toEqual([])

    say({ refusedBy: REFUSED, notes: [] })
    await settle()
    const reason = '插件「Guard」拒绝了这次操作（git push），不是用户拒绝的。理由：No pushes.'
    expect(answers(sessionId)).toEqual([answer('h1', { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })])
    daemon.emit(sessionId, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: `PreToolUse:Bash hook error: ${reason}`, is_error: true, tool_use_id: 'toolu_h1' }] }, parent_tool_use_id: null })
    const shown = () => host.items(STAGE).filter((item) => item.kind === 'approval' || item.kind === 'tool')
    expect(shown()).toMatchObject([
      { kind: 'tool', id: 't:toolu_h1', status: 'denied', output: reason },
      { kind: 'approval', tool: 'Bash', title: 'git push', toolItemId: 't:toolu_h1', resolution: 'denied', refusedBy: REFUSED }
    ])
    const live = shown()
    const again = await connect(sessionId)
    expect(again.items(STAGE).filter((item) => item.kind === 'approval' || item.kind === 'tool')).toEqual(live)
    expect(answers(sessionId)).toHaveLength(1)
  })

  it('says nothing to one taken back meanwhile, or whose process is gone', async () => {
    const { host, sessionId } = await started()
    const say: Array<(verdict: ToolVerdict) => void> = []
    ask = () => new Promise((resolve) => { say.push(resolve) })
    daemon.emit(sessionId, hook('h1'))
    daemon.emit(sessionId, { type: 'control_cancel_request', request_id: 'h1' })
    daemon.emit(sessionId, hook('h2'))
    daemon.exit(sessionId, 0)
    for (const each of say) each({ refusedBy: REFUSED, notes: [] })
    await settle()
    expect(answers(sessionId)).toEqual([])
    expect(cards(host)).toEqual([])
  })

  it('asks again about one left held when core went away, and once the daemon is back in reach', async () => {
    const { host, sessionId } = await started()
    ask = () => new Promise(() => {})
    daemon.emit(sessionId, hook('h1'))
    host.forget(sessionId, STAGE.stageId)
    ask = () => Promise.resolve({ refusedBy: REFUSED, notes: [] })
    const reach = daemon.assertConnected
    daemon.assertConnected = () => { throw new Error('daemon-disconnected') }
    const next = await connect(sessionId)
    await settle()
    expect(held).toHaveLength(2)
    expect(answers(sessionId)).toEqual([])
    expect(cards(next)).toEqual([])
    daemon.assertConnected = reach
    await next.open(STAGE, sessionId, 0, false)
    await settle()
    expect(held).toHaveLength(3)
    expect(answers(sessionId)).toHaveLength(1)
    expect(cards(next)).toMatchObject([{ resolution: 'denied', refusedBy: REFUSED }])
  })

  it('never asks of a question, a plan or bookkeeping, and logs of an edit only where it is', async () => {
    const { sessionId } = await started()
    for (const tool of ['AskUserQuestion', 'ExitPlanMode', 'ToolSearch']) daemon.emit(sessionId, hook(tool, tool, {}))
    expect(answers(sessionId)).toEqual(['AskUserQuestion', 'ExitPlanMode', 'ToolSearch'].map((id) => answer(id, {})))
    expect(held).toEqual([])
    daemon.emit(sessionId, hook('w', 'Write', { file_path: '/work/repo/a', content: 'long text' }))
    expect(held).toMatchObject([{ tool: 'Write', title: '/work/repo/a' }])
    const logged = [...ChatLog.of(root, 'c1', 's1').records()].filter((record) => record.dir === 'in' && JSON.stringify(record.frame).includes('hook_callback'))
    expect(logged.at(-1)).toMatchObject({ frame: { type: 'control_request', request_id: 'w', request: { subtype: 'hook_callback', callback_id: 'antumi-before-tool', input: { tool_name: 'Write', tool_use_id: 'toolu_w', tool_input: { file_path: '/work/repo/a' } } } } })
    expect(JSON.stringify(logged)).not.toMatch(/long text|transcript_path/)
  })
})
