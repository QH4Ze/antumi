import { validCloudEnvironmentId } from '@antumi/protocol'
import type { CloudBridgeKind } from './cloud-bridge-command'

export type CloudBridgeTurnRequest = {
  type: 'turn'
  turnId: string
  text: string
  model?: string | null
  effort?: string | null
  permissionMode?: string | null
}

export type CloudBridgeInbound =
  | CloudBridgeTurnRequest
  | { type: 'interrupt' }
  | { type: 'option'; option: 'model' | 'effort' | 'permissionMode'; value: string }

export type CloudBridgeOutbound =
  | { type: 'bridge.ready'; kind: CloudBridgeKind; sessionId: string | null; model: string | null; effort: string | null; permissionMode: string | null }
  | { type: 'bridge.session'; sessionId: string }
  | { type: 'bridge.text_delta'; turnId: string; itemId: string; text: string }
  | { type: 'bridge.text'; turnId: string; itemId: string; text: string; streaming: boolean }
  | { type: 'bridge.result_text'; turnId: string; itemId: string; text: string }
  | { type: 'bridge.reasoning_delta'; turnId: string; itemId: string; text: string }
  | { type: 'bridge.reasoning'; turnId: string; itemId: string; text: string; streaming: boolean }
  | { type: 'bridge.tool'; turnId: string; itemId: string; name: string; title: string; status: 'running' | 'completed' | 'failed'; input?: string | null; output?: string | null }
  | { type: 'bridge.usage'; turnId: string; input: number; output: number }
  | { type: 'bridge.turn_done'; turnId: string; ok: boolean; cancelled?: boolean; error?: string | null }
  | { type: 'bridge.error'; message: string }

export type CloudCliInvocation = {
  executable: string
  args: string[]
  stdinText?: string
  fallback?: { executable: string; args: string[]; stdinText?: string }
}

const AGY_CLOUD_MODES: Record<string, string> = {
  acceptEdits: 'accept-edits',
  auto: 'auto',
  plan: 'plan'
}

export function buildCloudCliInvocation(params: {
  kind: CloudBridgeKind
  executable: string
  environmentId?: string | null
  sessionId?: string | null
  text: string
  model?: string | null
  effort?: string | null
  permissionMode?: string | null
  allowBypass?: boolean
  instructions?: string | null
}): CloudCliInvocation {
  const { kind, executable, environmentId, sessionId, text, model, effort, permissionMode, allowBypass, instructions } = params
  if (environmentId && !validCloudEnvironmentId(environmentId)) {
    throw new Error('invalid cloud environment id')
  }
  const prompt = !sessionId && instructions?.trim() ? `${instructions.trim()}\n\n${text}` : text

  if (kind === 'codex') {
    if (sessionId) {
      return {
        executable,
        args: [
          'exec', 'resume', sessionId, '--cloud', '--json',
          ...(model ? ['--model', model] : []),
          ...(effort ? ['--effort', effort] : []),
          '--', '-'
        ],
        stdinText: prompt
      }
    }
    return {
      executable,
      args: [
        'exec', '--cloud', '--json',
        ...(environmentId ? ['--env', environmentId] : []),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        '--', '-'
      ],
      stdinText: prompt
    }
  }

  if (kind === 'antigravity') {
    const modeFlag = permissionMode && AGY_CLOUD_MODES[permissionMode] ? ['--mode', AGY_CLOUD_MODES[permissionMode]!] : []
    const bypassFlag = permissionMode === 'bypass' && allowBypass ? ['--dangerously-skip-permissions'] : []
    return {
      executable,
      args: [
        '-p', '--output-format', 'stream-json', '--remote-agent',
        ...(environmentId ? ['--project', environmentId] : []),
        ...(sessionId ? ['--resume', sessionId] : []),
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        ...modeFlag,
        ...bypassFlag,
        '--',
        prompt
      ]
    }
  }

  // Claude Code cloud: prefer structured stream-json when supported, fall back cleanly to plain --cloud.
  const baseClaude = [
    '--cloud',
    ...(sessionId ? [sessionId] : []),
    ...(environmentId && !sessionId ? ['--environment', environmentId] : []),
    ...(model ? ['--model', model] : []),
    ...(effort ? ['--effort', effort] : [])
  ]
  return {
    executable,
    args: [...baseClaude, '-p', '--verbose', '--output-format', 'stream-json', '--', prompt],
    fallback: {
      executable,
      args: [...baseClaude, '--', prompt]
    }
  }
}

export function isClaudeStreamFlagConflict(stderr: string): boolean {
  return /--cloud.*(--print|-p|--output-format)|(--print|-p|--output-format).*--cloud|cannot be used with/i.test(stderr)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return null
}

function readNumber(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = obj[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

export function extractCloudSessionIdFromText(text: string): string | null {
  const urlMatch = /https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9_-]+)/i.exec(text)
  if (urlMatch?.[1]) return urlMatch[1]
  const idMatch = /\b(session_[A-Za-z0-9_-]{8,})\b/.exec(text)
  return idMatch?.[1] ?? null
}

export function normalizeCloudLine(kind: CloudBridgeKind, turnId: string, line: string): CloudBridgeOutbound[] {
  const trimmed = line.trim()
  if (!trimmed) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    const events: CloudBridgeOutbound[] = []
    if (kind === 'claude') {
      const sid = extractCloudSessionIdFromText(trimmed)
      if (sid) events.push({ type: 'bridge.session', sessionId: sid })
    }
    events.push({ type: 'bridge.text_delta', turnId, itemId: `${turnId}:msg`, text: `${trimmed}\n` })
    return events
  }
  const obj = asRecord(parsed)
  if (!obj) return []
  const out: CloudBridgeOutbound[] = []

  const sessionId = readString(obj, 'thread_id', 'session_id', 'conversation_id', 'sessionId', 'conversationId', 'threadId')
  if (sessionId) out.push({ type: 'bridge.session', sessionId })

  const type = readString(obj, 'type') ?? ''

  // Codex exec --json events
  if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
    const item = asRecord(obj.item)
    if (item) {
      const itemType = readString(item, 'type') ?? ''
      const itemId = readString(item, 'id') ?? `${turnId}:${itemType || 'item'}`
      const streaming = type !== 'item.completed'
      if (itemType === 'agent_message' || itemType === 'assistant_message' || itemType === 'message') {
        const text = readString(item, 'text') ?? ''
        if (text) out.push({ type: 'bridge.text', turnId, itemId, text, streaming })
      } else if (itemType === 'reasoning' || itemType === 'thinking') {
        const text = readString(item, 'text') ?? ''
        if (text) out.push({ type: 'bridge.reasoning', turnId, itemId, text, streaming })
      } else if (itemType === 'command_execution' || itemType === 'file_change' || itemType === 'mcp_tool_call' || itemType === 'web_search') {
        const name = itemType === 'command_execution' ? 'Shell' : itemType === 'file_change' ? 'Edit' : itemType === 'web_search' ? 'WebSearch' : (readString(item, 'tool', 'name') ?? 'Tool')
        const title = readString(item, 'command', 'query', 'tool', 'name') ?? name
        const statusRaw = readString(item, 'status')
        const status = streaming ? 'running' : statusRaw === 'failed' || statusRaw === 'error' ? 'failed' : 'completed'
        const output = readString(item, 'aggregated_output', 'output', 'result')
        out.push({ type: 'bridge.tool', turnId, itemId, name, title, status, output })
      } else if (itemType === 'error') {
        const message = readString(item, 'message', 'text') ?? 'Cloud error'
        out.push({ type: 'bridge.error', message })
      }
    }
    return out
  }

  if (type === 'turn.completed' || type === 'result') {
    const usage = asRecord(obj.usage)
    if (usage) {
      const input = readNumber(usage, 'input_tokens', 'prompt_tokens', 'inputTokens') ?? 0
      const output = readNumber(usage, 'output_tokens', 'completion_tokens', 'outputTokens') ?? 0
      if (input > 0 || output > 0) out.push({ type: 'bridge.usage', turnId, input, output })
    }
    const resultText = readString(obj, 'result', 'text')
    if (resultText && type === 'result') {
      out.push({ type: 'bridge.result_text', turnId, itemId: `${turnId}:msg`, text: resultText })
    }
    return out
  }

  // Claude / Antigravity stream-json events
  if (type === 'stream_event') {
    const event = asRecord(obj.event)
    const delta = event ? asRecord(event.delta) : null
    if (delta) {
      const deltaType = readString(delta, 'type')
      if (deltaType === 'text_delta') {
        const text = readString(delta, 'text')
        if (text) out.push({ type: 'bridge.text_delta', turnId, itemId: `${turnId}:msg`, text })
      } else if (deltaType === 'thinking_delta') {
        const text = readString(delta, 'thinking', 'text')
        if (text) out.push({ type: 'bridge.reasoning_delta', turnId, itemId: `${turnId}:think`, text })
      }
    }
    return out
  }

  if (type === 'assistant') {
    const message = asRecord(obj.message)
    const content = message?.content
    if (Array.isArray(content)) {
      const texts: string[] = []
      const thoughts: string[] = []
      let idx = 0
      for (const blockRaw of content) {
        const block = asRecord(blockRaw)
        if (!block) continue
        const blockType = readString(block, 'type')
        if (blockType === 'text') {
          const text = readString(block, 'text')
          if (text) texts.push(text)
        } else if (blockType === 'thinking' || blockType === 'reasoning') {
          const text = readString(block, 'thinking', 'text')
          if (text) thoughts.push(text)
        } else if (blockType === 'tool_use') {
          const id = readString(block, 'id') ?? `${turnId}:tool:${idx}`
          const name = readString(block, 'name') ?? 'Tool'
          out.push({ type: 'bridge.tool', turnId, itemId: id, name, title: name, status: 'completed', input: block.input !== undefined ? JSON.stringify(block.input) : null })
        }
        idx += 1
      }
      if (thoughts.length) out.push({ type: 'bridge.reasoning', turnId, itemId: `${turnId}:think`, text: thoughts.join('\n'), streaming: false })
      if (texts.length) out.push({ type: 'bridge.text', turnId, itemId: `${turnId}:msg`, text: texts.join(''), streaming: false })
    } else {
      const text = readString(obj, 'text', 'content')
      if (text) out.push({ type: 'bridge.text', turnId, itemId: `${turnId}:msg`, text, streaming: false })
    }
    return out
  }

  if (type === 'delta' || type === 'content_delta' || type === 'text' || type === 'message') {
    const text = readString(obj, 'delta', 'text', 'content')
    if (text) out.push({ type: 'bridge.text_delta', turnId, itemId: `${turnId}:msg`, text })
    return out
  }

  if (type === 'thinking' || type === 'reasoning' || type === 'thought') {
    const text = readString(obj, 'delta', 'thinking', 'text', 'content')
    if (text) out.push({ type: 'bridge.reasoning_delta', turnId, itemId: `${turnId}:think`, text })
    return out
  }

  if (type === 'tool_use' || type === 'tool_call') {
    const id = readString(obj, 'id', 'call_id', 'toolCallId') ?? `${turnId}:tool`
    const name = readString(obj, 'name', 'tool') ?? 'Tool'
    out.push({ type: 'bridge.tool', turnId, itemId: id, name, title: name, status: 'running', input: obj.input !== undefined ? JSON.stringify(obj.input) : null })
    return out
  }

  if (type === 'tool_result') {
    const id = readString(obj, 'tool_use_id', 'id', 'call_id', 'toolCallId') ?? `${turnId}:tool`
    const name = readString(obj, 'name', 'tool') ?? 'Tool'
    const isError = Boolean(obj.is_error || obj.error)
    const output = readString(obj, 'content', 'output', 'result')
    out.push({ type: 'bridge.tool', turnId, itemId: id, name, title: name, status: isError ? 'failed' : 'completed', output })
    return out
  }

  if (type === 'error' || type === 'turn.failed') {
    const errObj = asRecord(obj.error)
    const message = readString(obj, 'message') ?? (errObj ? readString(errObj, 'message') : null) ?? 'Cloud execution failed'
    out.push({ type: 'bridge.error', message })
    return out
  }

  return out
}
