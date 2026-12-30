import { agentCloudEnvironment, type AgentKind, type ChatOption, type ChatReference, type ChatTurnActivity } from '@antumi/protocol'
import type { ChatAnswer, ChatDriver, ChatImageFile, ChatOutgoing, ChatRecord, ChatStageOptions, StageMessage } from '../chat-driver'
import { ChatItems, clip } from '../chat-items'
import type { CloudBridgeInbound, CloudBridgeOutbound } from '../cloud-bridge'
import { Rejection } from '../rejection'

export class CloudBridgeDriver implements ChatDriver {
  readonly items: ChatItems
  private isReady = false
  private startError: string | null = null
  private sessionId: string | null
  private model: string | null
  private effort: string | null
  private permissionMode: string | null
  private readonly permissionModes: readonly string[]
  private activeTurn: { turnId: string; startedAt: number; text: string; hasAssistantText: boolean; usage?: { input: number; output: number } } | null = null
  private turnCount = 0
  private readonly messages: StageMessage[] = []
  private readonly itemTexts = new Map<string, string>()

  constructor(private readonly agent: AgentKind, stageId: string, private readonly options: ChatStageOptions) {
    this.items = new ChatItems(stageId)
    this.sessionId = options.resume ?? null
    this.model = options.preferred?.model ?? null
    this.effort = options.preferred?.effort ?? null
    this.permissionModes = agentCloudEnvironment(agent)?.permissionModes ?? []
    this.permissionMode = options.preferred?.permissionMode && this.permissionModes.includes(options.preferred.permissionMode)
      ? options.preferred.permissionMode
      : this.permissionModes[0] ?? null
  }

  private putState(at: number, activity: string | null = null): void {
    this.items.put({
      id: 'state',
      kind: 'state',
      permissionMode: this.permissionMode,
      permissionModes: [...this.permissionModes],
      model: this.model,
      models: [],
      effort: this.effort,
      context: null,
      todos: [],
      activity,
      turnUsage: this.activeTurn?.usage ?? null,
      queued: null,
      queue: [],
      steerable: false,
      commands: []
    }, at)
  }

  apply(record: ChatRecord): void {
    if (record.dir === 'exit') {
      if (!this.isReady && !this.startError) this.startError = '云端会话桥接进程意外退出'
      if (this.activeTurn) {
        const turn = this.activeTurn
        this.activeTurn = null
        this.items.settleTools('interrupted', record.at)
        this.items.put({
          id: `turn:${turn.turnId}`,
          kind: 'turn',
          state: 'failed',
          error: '云端会话进程已退出',
          durationMs: Math.max(0, record.at - turn.startedAt),
          usage: turn.usage ?? null
        }, record.at)
        this.putState(record.at, null)
      }
      return
    }

    if (record.dir === 'option') {
      if (record.option === 'model') this.model = record.value
      else if (record.option === 'effort') this.effort = record.value
      else if (record.option === 'permissionMode') this.permissionMode = record.value
      this.putState(record.at, this.activeTurn ? '云端执行中…' : null)
      return
    }

    if (record.dir === 'in') {
      const frame = record.frame as Partial<CloudBridgeInbound> | null
      if (!frame || typeof frame !== 'object') return
      if (frame.type === 'turn' && typeof frame.turnId === 'string' && typeof frame.text === 'string') {
        const seqMatch = /^c(\d+)$/.exec(frame.turnId)
        if (seqMatch) this.turnCount = Math.max(this.turnCount, Number(seqMatch[1]))
        this.activeTurn = { turnId: frame.turnId, startedAt: record.at, text: '', hasAssistantText: false }
        this.itemTexts.clear()
        this.items.put({ id: `u:${frame.turnId}`, kind: 'user', text: frame.text, images: [] }, record.at)
        this.messages.push({ role: 'user', text: frame.text, eventKey: `u:${frame.turnId}`, complete: true })
        this.putState(record.at, '云端执行中…')
      } else if (frame.type === 'option' && typeof frame.option === 'string' && typeof frame.value === 'string') {
        if (frame.option === 'model') this.model = frame.value
        else if (frame.option === 'effort') this.effort = frame.value
        else if (frame.option === 'permissionMode') this.permissionMode = frame.value
        this.putState(record.at, this.activeTurn ? '云端执行中…' : null)
      }
      return
    }

    if (record.dir !== 'out') return
    const frame = record.frame as Partial<CloudBridgeOutbound> | null
    if (!frame || typeof frame !== 'object' || typeof frame.type !== 'string') return

    switch (frame.type) {
      case 'bridge.ready': {
        this.isReady = true
        if (frame.sessionId) this.sessionId = frame.sessionId
        if (frame.model !== undefined) this.model = frame.model
        if (frame.effort !== undefined) this.effort = frame.effort
        if (frame.permissionMode !== undefined && this.permissionModes.includes(frame.permissionMode ?? '')) {
          this.permissionMode = frame.permissionMode
        }
        this.putState(record.at, null)
        break
      }
      case 'bridge.session': {
        if (typeof frame.sessionId === 'string' && frame.sessionId) this.sessionId = frame.sessionId
        break
      }
      case 'bridge.text_delta': {
        if (!frame.itemId || typeof frame.text !== 'string') break
        const existing = this.items.get(frame.itemId)
        if (!existing) {
          this.items.put({ id: frame.itemId, kind: 'assistant', text: frame.text, streaming: true }, record.at)
        } else {
          this.items.append(frame.itemId, frame.text)
        }
        const nextText = (this.itemTexts.get(frame.itemId) ?? '') + frame.text
        this.itemTexts.set(frame.itemId, nextText)
        if (this.activeTurn) {
          this.activeTurn.hasAssistantText = true
          this.activeTurn.text = [...this.itemTexts.values()].join('\n')
        }
        break
      }
      case 'bridge.text': {
        if (!frame.itemId || typeof frame.text !== 'string') break
        this.itemTexts.set(frame.itemId, frame.text)
        this.items.put({ id: frame.itemId, kind: 'assistant', text: frame.text, streaming: Boolean(frame.streaming) }, record.at)
        if (this.activeTurn) {
          this.activeTurn.hasAssistantText = true
          this.activeTurn.text = [...this.itemTexts.values()].join('\n')
        }
        break
      }
      case 'bridge.result_text': {
        if (!frame.itemId || typeof frame.text !== 'string' || this.activeTurn?.hasAssistantText) break
        this.itemTexts.set(frame.itemId, frame.text)
        this.items.put({ id: frame.itemId, kind: 'assistant', text: frame.text, streaming: false }, record.at)
        if (this.activeTurn) {
          this.activeTurn.hasAssistantText = true
          this.activeTurn.text = frame.text
        }
        break
      }
      case 'bridge.reasoning_delta': {
        if (!frame.itemId || typeof frame.text !== 'string') break
        const existing = this.items.get(frame.itemId)
        if (!existing) {
          this.items.put({ id: frame.itemId, kind: 'reasoning', text: frame.text, streaming: true }, record.at)
        } else {
          this.items.append(frame.itemId, frame.text)
        }
        break
      }
      case 'bridge.reasoning': {
        if (!frame.itemId || typeof frame.text !== 'string') break
        this.items.put({ id: frame.itemId, kind: 'reasoning', text: frame.text, streaming: Boolean(frame.streaming) }, record.at)
        break
      }
      case 'bridge.tool': {
        if (!frame.itemId || !frame.name) break
        const status = frame.status === 'completed' ? 'done' : frame.status ?? 'running'
        this.items.put({
          id: frame.itemId,
          kind: 'tool',
          name: frame.name,
          title: frame.title || frame.name,
          status,
          input: frame.input ? clip(frame.input) : null,
          output: frame.output ? clip(frame.output) : null,
          diffs: []
        }, record.at)
        break
      }
      case 'bridge.usage': {
        if (this.activeTurn && typeof frame.input === 'number' && typeof frame.output === 'number') {
          this.activeTurn.usage = { input: frame.input, output: frame.output }
          this.putState(record.at, '云端执行中…')
        }
        break
      }
      case 'bridge.error': {
        if (typeof frame.message === 'string' && frame.message) {
          this.items.notice('error', frame.message, record.at)
        }
        break
      }
      case 'bridge.turn_done': {
        const turn = this.activeTurn
        if (!turn) break
        this.activeTurn = null
        // Close streaming state on assistant/reasoning items from this turn
        for (const item of this.items.list()) {
          if ((item.kind === 'assistant' || item.kind === 'reasoning') && item.streaming) {
            this.items.put({ ...item, streaming: false }, record.at)
          }
        }
        if (!frame.ok) this.items.settleTools(frame.cancelled ? 'interrupted' : 'failed', record.at)
        if (turn.text.trim()) {
          this.messages.push({ role: 'assistant', text: turn.text.trim(), eventKey: `a:${turn.turnId}`, complete: true })
        }
        this.items.put({
          id: `turn:${turn.turnId}`,
          kind: 'turn',
          state: frame.ok ? 'completed' : frame.cancelled ? 'interrupted' : 'failed',
          error: frame.ok ? null : (frame.error ?? null),
          durationMs: Math.max(0, record.at - turn.startedAt),
          usage: turn.usage ?? null
        }, record.at)
        this.putState(record.at, null)
        break
      }
    }
  }

  due(): unknown[] { return [] }
  ready(): boolean { return this.isReady }
  failure(): string | null { return this.startError }
  activity(): ChatTurnActivity { return this.activeTurn ? 'running' : 'idle' }
  providerSessionId(): string | null { return this.sessionId }
  supportsImageInput(): boolean { return false }
  canSteer(): boolean { return false }

  send(text: string, _images?: readonly ChatImageFile[], _references?: readonly ChatReference[]): ChatOutgoing {
    if (!this.isReady) throw new Rejection('chat-starting', '云端会话正在初始化')
    if (this.activeTurn) throw new Rejection('chat-busy', '上一轮云端任务仍在运行')
    const turnId = `c${++this.turnCount}`
    const frame: CloudBridgeInbound = {
      type: 'turn',
      turnId,
      text,
      model: this.model,
      effort: this.effort,
      permissionMode: this.permissionMode
    }
    return { wire: frame, logged: frame }
  }

  steer(): ChatOutgoing {
    throw new Rejection('chat-no-steer', '云端会话不支持回合中插话')
  }

  respond(_requestId: string, _answer: ChatAnswer): unknown[] {
    return []
  }

  interrupt(): unknown[] {
    if (!this.activeTurn) return []
    const frame: CloudBridgeInbound = { type: 'interrupt' }
    return [frame]
  }

  setOption(option: ChatOption, value: string): unknown[] {
    if (!this.isReady) throw new Rejection('chat-starting', '云端会话正在初始化')
    if (option === 'serviceTier') throw new Rejection('chat-option-invalid', '云端会话不支持切换速度档位')
    if (option === 'permissionMode' && !this.permissionModes.includes(value)) {
      throw new Rejection('chat-option-invalid', `${this.agent} 云端会话不支持此权限模式`)
    }
    const frame: CloudBridgeInbound = { type: 'option', option, value }
    return [frame]
  }

  queuedToSend() { return null }
  logged(frame: unknown): unknown | null { return frame }
  takeMessages(): StageMessage[] { return this.messages.splice(0, this.messages.length) }
}
