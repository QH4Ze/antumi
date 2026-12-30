import type { AgentKind, BrowserAction, ChatDecision } from '@antumi/protocol'
import { adapterOf } from './agents'
import { TERMINAL_DECISION_WAIT_MS } from './agent-terminals'
import type { BrowserService } from './browser-service'
import { resolveUploadFiles } from './browser-upload'
import { LateAnswers } from './late-answers'
import { Rejection } from './rejection'

// Gives a page the files an agent picks, once the user lets it: the browser reaches past the
// sandbox an agent runs in, which may read any file here and send it nowhere. An agent that asks
// for MCP tools itself goes straight through, its mode having settled it; for one that asks
// nothing (Codex), Antumi asks in the chat: these files once, or whatever it gives this site in the
// conversation.
export class AgentUploads {
  private readonly answers: LateAnswers

  constructor(
    private readonly agent: (conversationId: string) => AgentKind,
    private readonly browser: Pick<BrowserService, 'uploadSite' | 'upload'>,
    private readonly ask: (conversationId: string, site: string, files: readonly string[]) => Promise<ChatDecision>,
    waitMs = TERMINAL_DECISION_WAIT_MS
  ) {
    this.answers = new LateAnswers(waitMs)
  }

  async run(conversationId: string, tabId: string, ref: string, paths: readonly string[]): Promise<BrowserAction> {
    // Before asking: a tab it may not use, or a file that is not there, could only waste a yes.
    const site = this.browser.uploadSite(conversationId, tabId)
    const files = await resolveUploadFiles(paths)
    if (adapterOf(this.agent(conversationId)).mcpApproval === 'antumi') {
      // Where the files really are: a link's own name could hide what it leads to.
      const real = files.map((file) => file.path)
      const outcome = await this.answers.settle(JSON.stringify([conversationId, site]), JSON.stringify([conversationId, site, real]), () => this.ask(conversationId, site, real))
      if (outcome === 'awaiting') throw new Rejection('browser-upload-awaiting-user', '还没有上传：在等用户在 Antumi 里确认。用户同意后用同样的文件再调用一次。')
      if (outcome === 'denied') throw new Rejection('browser-upload-denied', '用户没有同意，没有上传。不要换一种方式去做同一件事。')
    }
    return this.browser.upload(conversationId, tabId, ref, files, site)
  }
}
