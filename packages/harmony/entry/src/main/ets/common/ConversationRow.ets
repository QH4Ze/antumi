import { Conversation, ago } from '../model/conversation';
import { conversationStatus, elapsed, opensToAnswer, quickAnswer, requestIsCommand, requestText, stateWord, turnStart } from '../model/conversation-rows';
import { say } from '../model/words';
import { InboxRow } from './InboxRow';
import { FaceTile } from './AgentFace';
import { plainSnippet } from '../model/search-snippet';

// One conversation in the list: its state, what its agent is at or asks, and where it works.
@Component
export struct ConversationRow {
  @Prop conversation: Conversation | null = null;
  @Prop first: boolean = false;
  // The timer and the turning ring move only while the list is shown.
  @Prop ticking: boolean = true;
  @Prop now: number = Date.now();
  @Prop operates: boolean = false;
  // How many characters of a command the line under the row shows (conversation-rows.ts).
  @Prop room: number = 0;
  // 'allow' or 'deny' while that answer is on its way, '' otherwise.
  @Prop busy: string = '';
  // The third line after the agent's mark: where it works, or who it waits for (waitingContext).
  @Prop context: string = '';
  // The saved agent it runs as, whose face stands for the mark: '' for an agent called as it is.
  @Prop faceId: string = '';
  @Prop mascot: string = '';
  @Prop faceColor: string = '';
  // A search hit in its chat's text, shown in place of the preview; '' for none.
  @Prop snippet: string = '';
  // Where the row may be archived or deleted: a long press opens its actions.
  @Prop holdable: boolean = false;
  onOpen: () => void = () => {};
  onHold: () => void = () => {};
  onAnswer: (decision: string) => void = () => {};

  private status(): string {
    return this.conversation !== null ? conversationStatus(this.conversation) : 'idle';
  }

  private title(): string {
    return this.conversation !== null && this.conversation.title.length > 0 ? this.conversation.title : say('untitled');
  }

  private preview(): string {
    const conversation = this.conversation;
    if (conversation === null) return '';
    const status = this.status();
    if (status === 'waiting') return requestText(conversation);
    if (this.snippet.length > 0) return plainSnippet(this.snippet);
    if (status === 'running') return conversation.doing ?? '';
    if (status === 'failed' && conversation.lastExitCode !== null && conversation.lastExitCode !== 0) return say('exited_with', conversation.lastExitCode);
    return '';
  }

  // The state word, in the user's words.
  private word(): string {
    const word = this.conversation !== null ? stateWord(this.conversation) : '';
    if (word === 'approval') return say('needs_approval');
    if (word === 'question') return say('asks_you');
    if (word === 'working') return say('state_working');
    if (word === 'done') return say('state_done');
    if (word === 'failed') return say('state_failed');
    return '';
  }

  private started(): number | null {
    return this.conversation !== null ? turnStart(this.conversation) : null;
  }

  private quick(): boolean {
    return this.conversation !== null && this.status() === 'waiting' && quickAnswer(this.conversation.request, this.operates, this.room);
  }

  // 回答 for a question, 查看 for an approval too long to answer here.
  private openWord(): string {
    const conversation = this.conversation;
    if (conversation === null || this.status() !== 'waiting' || !this.operates) return '';
    if (conversation.request !== null && conversation.request.kind === 'question') return say('answer');
    return opensToAnswer(conversation.request, this.operates, this.room) ? say('view_request') : '';
  }

  build() {
    InboxRow({
      status: this.status(),
      first: this.first,
      ticking: this.ticking,
      title: this.title(),
      time: this.started() !== null ? elapsed(this.now - this.started()!) : ago(this.conversation !== null ? this.conversation.updatedAt : 0, this.now),
      timing: this.started() !== null,
      word: this.word(),
      preview: this.preview(),
      previewLines: this.snippet.length > 0 && this.status() !== 'waiting' ? 2 : 1,
      context: this.context,
      openWord: this.openWord(),
      asks: this.quick() ? requestText(this.conversation!) : '',
      asksCommand: this.conversation !== null && requestIsCommand(this.conversation),
      busy: this.busy,
      holdable: this.holdable,
      onOpen: () => this.onOpen(),
      onHold: () => this.onHold(),
      onAnswer: (decision: string) => this.onAnswer(decision)
    }) {
      FaceTile({ agent: this.conversation !== null ? this.conversation.agent : '', backend: this.conversation !== null ? this.conversation.backend : null, faceId: this.faceId, mascot: this.mascot, color: this.faceColor })
    }
  }
}
