import { describe, expect, it } from 'vitest'
import { buildCloudCliInvocation, isClaudeStreamFlagConflict, normalizeCloudLine } from './cloud-bridge'
import { CloudBridgeDriver } from './agents/cloud-bridge-driver'

describe('cloud-bridge invocation & normalization', () => {
  it('builds codex cloud exec and resume commands', () => {
    const first = buildCloudCliInvocation({
      kind: 'codex',
      executable: 'codex',
      environmentId: 'env_abc',
      text: 'fix tests',
      model: 'gpt-5',
      effort: 'high'
    })
    expect(first.args).toEqual(['exec', '--cloud', '--json', '--env', 'env_abc', '--model', 'gpt-5', '--effort', 'high', '--', '-'])
    expect(first.stdinText).toBe('fix tests')

    const next = buildCloudCliInvocation({
      kind: 'codex',
      executable: 'codex',
      sessionId: 'thr_123',
      text: 'continue'
    })
    expect(next.args).toEqual(['exec', 'resume', 'thr_123', '--cloud', '--json', '--', '-'])
  })

  it('builds antigravity --remote-agent invocation with -- before prompt and rejects flag injection', () => {
    const inv = buildCloudCliInvocation({
      kind: 'antigravity',
      executable: 'agy',
      environmentId: 'My Remote Project',
      text: '- check logs',
      permissionMode: 'auto',
      model: 'gemini-4-neon',
      effort: 'high'
    })
    expect(inv.args).toEqual([
      '-p', '--output-format', 'stream-json', '--remote-agent',
      '--project', 'My Remote Project',
      '--model', 'gemini-4-neon', '--effort', 'high',
      '--mode', 'auto',
      '--',
      '- check logs'
    ])
    expect(() => buildCloudCliInvocation({
      kind: 'codex',
      executable: 'codex',
      environmentId: '--dangerously-bypass',
      text: 'hi'
    })).toThrow('invalid cloud environment id')
  })

  it('builds claude --cloud invocation with fallback and detects flag conflicts', () => {
    const inv = buildCloudCliInvocation({
      kind: 'claude',
      executable: 'claude',
      environmentId: 'ccpool_1',
      text: 'hello'
    })
    expect(inv.args).toContain('--cloud')
    expect(inv.args).toContain('--environment')
    expect(inv.fallback?.args).toEqual(['--cloud', '--environment', 'ccpool_1', '--', 'hello'])
    expect(isClaudeStreamFlagConflict('error: --cloud cannot be used with --output-format')).toBe(true)
  })

  it('normalizes codex JSONL, claude stream-json, and plain URL session text', () => {
    expect(normalizeCloudLine('codex', 'c1', JSON.stringify({ type: 'thread.started', thread_id: 'thr_99' }))).toEqual([
      { type: 'bridge.session', sessionId: 'thr_99' }
    ])
    expect(normalizeCloudLine('codex', 'c1', JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Done!' } }))).toEqual([
      { type: 'bridge.text', turnId: 'c1', itemId: 'm1', text: 'Done!', streaming: false }
    ])
    expect(normalizeCloudLine('claude', 'c1', 'Created cloud session: https://claude.ai/code/session_abc12345')).toEqual([
      { type: 'bridge.session', sessionId: 'session_abc12345' },
      { type: 'bridge.text_delta', turnId: 'c1', itemId: 'c1:msg', text: 'Created cloud session: https://claude.ai/code/session_abc12345\n' }
    ])
  })
})

describe('CloudBridgeDriver lifecycle', () => {
  it('handles ready, send, streaming output, tool, usage, and turn completion', () => {
    const driver = new CloudBridgeDriver('antigravity', 'stage-1', {
      cwd: '/tmp',
      extraDirs: [],
      resume: null,
      executionEnvironment: { kind: 'cloud', environmentId: 'proj-1' }
    })
    expect(driver.ready()).toBe(false)
    expect(driver.supportsImageInput()).toBe(false)

    driver.apply({ dir: 'out', at: 10, frame: { type: 'bridge.ready', kind: 'antigravity', sessionId: null, model: 'gemini-4-neon', effort: 'high', permissionMode: 'auto' } })
    expect(driver.ready()).toBe(true)
    expect(driver.activity()).toBe('idle')

    const outgoing = driver.send('hello cloud')
    driver.apply({ dir: 'in', at: 20, frame: outgoing.logged })
    expect(driver.activity()).toBe('running')

    driver.apply({ dir: 'out', at: 30, frame: { type: 'bridge.session', sessionId: 'conv-42' } })
    driver.apply({ dir: 'out', at: 35, frame: { type: 'bridge.text_delta', turnId: 'c1', itemId: 'c1:msg', text: 'Hi ' } })
    driver.apply({ dir: 'out', at: 40, frame: { type: 'bridge.text_delta', turnId: 'c1', itemId: 'c1:msg', text: 'there' } })
    driver.apply({ dir: 'out', at: 45, frame: { type: 'bridge.tool', turnId: 'c1', itemId: 't1', name: 'Shell', title: 'npm test', status: 'completed', output: 'ok' } })
    driver.apply({ dir: 'out', at: 50, frame: { type: 'bridge.usage', turnId: 'c1', input: 100, output: 20 } })
    driver.apply({ dir: 'out', at: 60, frame: { type: 'bridge.turn_done', turnId: 'c1', ok: true } })

    expect(driver.providerSessionId()).toBe('conv-42')
    expect(driver.activity()).toBe('idle')
    const msgs = driver.takeMessages()
    expect(msgs.map((m) => `${m.role}:${m.text}`)).toEqual(['user:hello cloud', 'assistant:Hi there'])
    const turnItem = driver.items.get('turn:c1')
    expect(turnItem?.kind === 'turn' && turnItem.state).toBe('completed')
  })

  it('applies dir: option records, restores turnCount across replay, and deduplicates stream/assistant/result frames', () => {
    const driver = new CloudBridgeDriver('claude', 'stage-2', {
      cwd: '/tmp',
      extraDirs: [],
      resume: null,
      executionEnvironment: { kind: 'cloud', environmentId: null }
    })
    driver.apply({ dir: 'out', at: 1, frame: { type: 'bridge.ready', kind: 'claude', sessionId: null, model: 'sonnet', effort: 'medium', permissionMode: null } })

    // Simulate replayed historical turn c1 + c2
    driver.apply({ dir: 'in', at: 10, frame: { type: 'turn', turnId: 'c1', text: 'first' } })
    driver.apply({ dir: 'out', at: 12, frame: { type: 'bridge.text', turnId: 'c1', itemId: 'c1:msg', text: 'reply 1', streaming: false } })
    driver.apply({ dir: 'out', at: 15, frame: { type: 'bridge.turn_done', turnId: 'c1', ok: true } })
    driver.apply({ dir: 'in', at: 20, frame: { type: 'turn', turnId: 'c2', text: 'second' } })
    driver.apply({ dir: 'out', at: 25, frame: { type: 'bridge.turn_done', turnId: 'c2', ok: true } })

    // Apply ChatHost dir: 'option' change
    driver.apply({ dir: 'option', at: 30, option: 'model', value: 'opus' })
    driver.apply({ dir: 'option', at: 31, option: 'effort', value: 'high' })
    const state = driver.items.get('state')
    expect(state?.kind === 'state' && state.model).toBe('opus')
    expect(state?.kind === 'state' && state.effort).toBe('high')

    // Next send must be c3 with updated model/effort
    const outgoing = driver.send('third')
    expect(outgoing.wire).toMatchObject({ type: 'turn', turnId: 'c3', model: 'opus', effort: 'high' })
    driver.apply({ dir: 'in', at: 40, frame: outgoing.logged })

    // Simulate Claude emitting stream_event + assistant + result for the same turn
    for (const line of [
      JSON.stringify({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Hello ' } } }),
      JSON.stringify({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'world' } } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello world' }] } }),
      JSON.stringify({ type: 'result', result: 'Hello world', usage: { input_tokens: 10, output_tokens: 5 } })
    ]) {
      for (const ev of normalizeCloudLine('claude', 'c3', line)) {
        driver.apply({ dir: 'out', at: 45, frame: ev })
      }
    }
    driver.apply({ dir: 'out', at: 50, frame: { type: 'bridge.turn_done', turnId: 'c3', ok: true } })

    const assistantItems = driver.items.list().filter((i) => i.kind === 'assistant' && i.id.startsWith('c3:'))
    expect(assistantItems).toHaveLength(1)
    expect(assistantItems[0]?.kind === 'assistant' && assistantItems[0].text).toBe('Hello world')
    const msgs = driver.takeMessages()
    expect(msgs.at(-1)).toMatchObject({ role: 'assistant', text: 'Hello world' })
  })
})
