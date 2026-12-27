import { conversationReferenceId } from '@antumi/protocol'

// Any web page can open such a link: only one that names a conversation, and nothing else, is taken.
// Kept until the window asks, which is late when the link started the app; the last one counts.
export class ConversationLinks {
  private waiting: string | null = null

  // Whether there was one among a launch's arguments, or in the link the system told of.
  receive(args: readonly string[]): boolean {
    const id = args.map(conversationReferenceId).findLast((each) => each !== null)
    if (!id) return false
    this.waiting = id
    return true
  }

  take(): string | null {
    const id = this.waiting
    this.waiting = null
    return id
  }
}
