import type { AgentKind, ChatDecision, DeviceAction, DeviceActionResult } from '@antumi/protocol'
import { adapterOf } from './agents'
import { TERMINAL_DECISION_WAIT_MS } from './agent-terminals'
import { LateAnswers } from './late-answers'
import { Rejection } from './rejection'

// What reaches past the emulator's screen: an app's code starts to run (an iOS one as a process of
// this Mac), or an address is opened that the browser would have asked about.
const REACHING = ['install', 'launch', 'openUrl'] as const
type Reaching = Extract<DeviceAction, { type: typeof REACHING[number] }>

function reaching(action: DeviceAction): action is Reaching {
  return REACHING.some((type) => type === action.type)
}

// What the user is asked about, on one line whatever the agent put in it. In the words of the call,
// as its row in the chat has them: core does not know the language of the interface.
function named(action: Reaching): string {
  const value = action.type === 'install' ? action.path : action.type === 'launch' ? action.app : action.url
  return `${action.type} · ${value.replace(/\s+/g, ' ')}`
}

// Does what an agent asks of an emulator, once the user lets it where that reaches past the screen.
// An agent that asks for MCP tools itself goes straight through, its mode having settled it; for
// one that asks nothing (Codex), Antumi asks in the chat: this once, or every install, launch or
// link in the conversation.
export class AgentDeviceApps {
  private readonly answers: LateAnswers

  constructor(
    private readonly agent: (conversationId: string) => AgentKind,
    // Throws where the emulator is not this conversation's to use, before the user is asked for nothing.
    private readonly check: (conversationId: string, id: string) => void,
    private readonly act: (conversationId: string, id: string, action: DeviceAction) => Promise<DeviceActionResult>,
    private readonly ask: (conversationId: string, id: string, title: string) => Promise<ChatDecision>,
    waitMs = TERMINAL_DECISION_WAIT_MS,
    lateMs?: number
  ) {
    this.answers = new LateAnswers(waitMs, lateMs)
  }

  async run(conversationId: string, id: string, action: DeviceAction): Promise<DeviceActionResult> {
    if (reaching(action) && adapterOf(this.agent(conversationId)).mcpApproval === 'antumi') {
      this.check(conversationId, id)
      await this.settle(conversationId, id, action)
    }
    return this.act(conversationId, id, action)
  }

  private async settle(conversationId: string, id: string, action: Reaching): Promise<void> {
    const outcome = await this.answers.settle(`${conversationId} ${action.type}`, JSON.stringify([conversationId, id, action]), () => this.ask(conversationId, id, named(action)))
    if (outcome === 'awaiting') throw new Rejection('device-awaiting-user', '还没有执行：在等用户在 Antumi 里确认。用户同意后用同样的参数再调用一次。')
    if (outcome === 'denied') throw new Rejection('device-denied', '用户没有同意，没有执行。不要换一种方式去做同一件事。')
  }
}
