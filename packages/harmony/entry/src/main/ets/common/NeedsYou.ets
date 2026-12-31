import { common } from '@kit.AbilityKit';
import { Session } from '../session/session';
import { Conversation } from '../model/conversation';
import { opensToAnswer, quickAnswer, requestIsCommand, requestText, waitingContext } from '../model/conversation-rows';
import { AgentProfile, conversationProfile } from '../model/agents';
import { DiscussionMember } from '../model/discussion';
import { say } from '../model/words';
import { openConversation, sessionFor } from './SessionPage';
import { PALETTE_KEY, Radius, Space, Type, currentColors } from './Theme';
import { PaletteColors } from '../model/palettes';
import { LOCKED_KEY } from '../platform/AppLock';
import { StatusGlyph } from './StatusGlyph';
import { ActionButton } from './Ui';
import { FaceTile, faceColorOf, faceIdOf, mascotOf } from './AgentFace';
import { SheetBody, sheetOptions } from './Sheet';
import { dockIn } from './Motion';
import { confirmTap, tap } from '../platform/Haptics';

// What waits on the user, wherever they are, as the Android app's waiting.tsx: a capsule over the
// bottom of the tabs (「N 件事等你」 and the first one), opening a sheet of everything waiting, each
// answered there: a plain approval allowed or denied, a question or a long command opened in its
// chat.

export const NEEDS_YOU_HEIGHT = 44;

@Component
export struct NeedsYouBar {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  @StorageProp(LOCKED_KEY) locked: boolean = false;
  pathStack: NavPathStack = new NavPathStack();
  @State version: number = 0;
  @State open: boolean = false;
  // `${id}:${decision}` while that answer is on its way.
  @State busy: string = '';
  private session: Session | null = null;
  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    const session = sessionFor(this.getUIContext().getHostContext() as common.UIAbilityContext);
    this.session = session;
    this.unsubscribe = session.subscribe(() => {
      this.version = session.version;
      // Answered the last one: nothing left to show.
      if (this.open && this.waiting().length === 0) this.open = false;
    });
    this.version = session.version;
  }

  aboutToDisappear(): void {
    if (this.unsubscribe !== null) this.unsubscribe();
  }

  private live(): Session {
    if (this.version < 0 || this.session === null) {
      this.session = sessionFor(this.getUIContext().getHostContext() as common.UIAbilityContext);
    }
    return this.session;
  }

  private waiting(): Conversation[] {
    return this.live().waiting();
  }

  // A group chat's member is told by the group's title and its own name, and opens the group.
  private memberOf(conversation: Conversation): string {
    const group = this.live().groupOf(conversation.id);
    const member = group !== null ? group.members.find((each: DiscussionMember) => each.conversationId === conversation.id) : undefined;
    return member !== undefined ? member.name : '';
  }

  private titleOf(conversation: Conversation): string {
    const group = this.live().groupOf(conversation.id);
    if (group !== null) return group.title.length > 0 ? group.title : say('untitled');
    return conversation.title.length > 0 ? conversation.title : say('untitled');
  }

  private context(conversation: Conversation): string {
    const context = waitingContext(conversation, conversation.parentId !== null ? this.live().conversations.get(conversation.parentId) : undefined);
    const member = this.memberOf(conversation);
    return member.length > 0 ? `${member} · ${context}` : context;
  }

  // The first one's title and what it asks, after the count.
  private first(): string {
    const conversation = this.waiting()[0];
    const member = this.memberOf(conversation);
    const asks = requestText(conversation);
    return `${this.titleOf(conversation)} · ${member.length > 0 ? say('group_member_said', member, asks) : asks}`;
  }

  private profile(conversation: Conversation): AgentProfile | null {
    return conversationProfile(conversation, this.live().agents);
  }

  private question(conversation: Conversation): boolean {
    return conversation.request !== null && conversation.request.kind === 'question';
  }

  private openChat(conversation: Conversation): void {
    this.open = false;
    openConversation(this.pathStack, this.live(), conversation.id);
  }

  private async answer(conversation: Conversation, decision: string): Promise<void> {
    const request = conversation.request;
    if (request === null) return;
    confirmTap();
    this.busy = `${conversation.id}:${decision}`;
    await this.live().respond(conversation.id, request.requestId, decision, null, null, null);
    this.busy = '';
  }

  // One waiting conversation: what it asks, who asks it and where, and its answer.
  @Builder
  Card(conversation: Conversation) {
    Column({ space: Space.md }) {
      Column({ space: 2 }) {
        Row({ space: 6 }) {
          if (this.question(conversation)) {
            StatusGlyph({ status: 'waiting' })
          } else {
            SymbolGlyph($r('sys.symbol.checkmark_shield'))
              .fontSize(14)
              .fontColor([this.colors.waiting])
          }
          Text(this.question(conversation) ? $r('app.string.asks_you') : $r('app.string.needs_approval'))
            .fontSize(Type.sectionLabel.size)
            .fontWeight(Type.sectionLabel.weight)
            .fontColor(this.colors.waiting)
        }
        .margin({ bottom: 6 })
        Text(this.titleOf(conversation))
          .fontSize(Type.rowTitle.size)
          .lineHeight(Type.rowTitle.line)
          .fontWeight(600)
          .fontColor(this.colors.text)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Row({ space: 6 }) {
          FaceTile({ agent: conversation.agent, backend: conversation.backend, faceId: faceIdOf(this.profile(conversation)), mascot: mascotOf(this.profile(conversation)),
            color: faceColorOf(this.profile(conversation)) })
          Text(this.context(conversation))
            .fontSize(Type.meta.size)
            .fontColor(this.colors.text3)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
        }
        .width('100%')
      }
      .alignItems(HorizontalAlign.Start)
      .width('100%')
      // A command shows whole, in its own block, since it is answered here.
      if (requestIsCommand(conversation)) {
        Text(requestText(conversation))
          .fontSize(13)
          .lineHeight(19)
          .fontFamily('monospace')
          .fontColor(this.colors.text)
          .width('100%')
          .padding({ left: Space.md, right: Space.md, top: 10, bottom: 10 })
          .borderRadius(Radius.tile)
          .backgroundColor(this.colors.raised)
      } else {
        Text(requestText(conversation))
          .fontSize(Type.rowTitle.size)
          .lineHeight(22)
          .fontColor(this.colors.text)
          .maxLines(4)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
      }
      if (quickAnswer(conversation.request, this.live().canOperate())) {
        Row({ space: Space.sm }) {
          ActionButton({ label: say('deny'), busy: this.busy === `${conversation.id}:deny`, disabled: this.busy.length > 0, onTap: () => {
            this.answer(conversation, 'deny');
          } })
            .layoutWeight(1)
          ActionButton({ label: say('allow'), kind: 'primary', busy: this.busy === `${conversation.id}:allow`, disabled: this.busy.length > 0, onTap: () => {
            this.answer(conversation, 'allow');
          } })
            .layoutWeight(1)
        }
        .width('100%')
      } else if (this.question(conversation) && this.live().canOperate()) {
        ActionButton({ label: say('answer'), kind: 'primary', onTap: () => this.openChat(conversation) })
      } else if (opensToAnswer(conversation.request, this.live().canOperate())) {
        ActionButton({ label: say('view_request'), kind: 'primary', onTap: () => this.openChat(conversation) })
      }
      if (quickAnswer(conversation.request, this.live().canOperate()) || !this.live().canOperate()) {
        Text(this.live().groupOf(conversation.id) !== null ? say('open_group_chat') : say('open_conversation'))
          .fontSize(Type.rowSub.size)
          .fontWeight(600)
          .fontColor(this.colors.accent)
          .alignSelf(ItemAlign.End)
          .onClick(() => {
            tap();
            this.openChat(conversation);
          })
      }
    }
    .alignItems(HorizontalAlign.Start)
    .width('100%')
    .padding(14)
    .borderRadius(Radius.group)
    .backgroundColor(this.colors.surface)
  }

  @Builder
  Sheet() {
    SheetBody() {
      ForEach(this.waiting(), (conversation: Conversation) => {
        this.Card(conversation)
      }, (conversation: Conversation) => `${conversation.id}:${conversation.updatedAt}:${conversation.request !== null ? conversation.request.requestId : ''}:` +
        `${this.busy}:${this.live().canOperate()}:${faceIdOf(this.profile(conversation))}:${this.titleOf(conversation)}`)
    }
  }

  build() {
    if (this.waiting().length > 0) {
      Row({ space: Space.sm }) {
        StatusGlyph({ status: 'waiting', side: 16 })
        Text(say('waiting_on_you', this.waiting().length))
          .fontSize(Type.rowSub.size)
          .fontWeight(600)
          .fontColor(this.colors.text)
          .maxLines(1)
        Text(this.first())
          .fontSize(Type.rowSub.size)
          .fontColor(this.colors.textMuted)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)
        SymbolGlyph($r('sys.symbol.chevron_up'))
          .fontSize(16)
          .fontColor([this.colors.text3])
      }
      .width('100%')
      .height(NEEDS_YOU_HEIGHT)
      .padding({ left: 14, right: 14 })
      .borderRadius(Radius.floating)
      .backgroundColor(this.colors.surface)
      .border({ width: 0.5, color: this.colors.border })
      .shadow({ radius: 20, color: this.colors.shadow, offsetY: 6 })
      .transition(dockIn())
      .accessibilityGroup(true)
      .accessibilityText(say('waiting_on_you', this.waiting().length))
      .onClick(() => {
        tap();
        this.open = true;
      })
      .bindSheet(this.open && !this.locked, this.Sheet(), sheetOptions(say('needs_you_title', this.waiting().length), this.colors, true, () => {
        this.open = false;
      }))
    }
  }
}
