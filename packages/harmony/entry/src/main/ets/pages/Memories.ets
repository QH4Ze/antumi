import { common } from '@kit.AbilityKit';
import { Session } from '../session/session';
import { Memory, MemoryList, MemorySection, memoryMeta, memorySections, replacesText } from '../model/memories';
import { AgentProfile } from '../model/agents';
import { say } from '../model/words';
import { sessionFor } from '../common/SessionPage';
import { PALETTE_KEY, Space, Type, currentColors } from '../common/Theme';
import { PaletteColors } from '../model/palettes';
import { ListGroup, ROW_PADDING, RowDivider } from '../common/ListGroup';
import { ActionButton, EmptyState, SmallButton } from '../common/Ui';
import { LinkBanner } from '../common/TabPage';
import { confirmTap } from '../platform/Haptics';

@Builder
export function MemoriesBuilder(name: string, param: Object) {
  MemoriesPage({ profileId: typeof param === 'string' ? param : '' })
}

// How long after an entry went the next may be accepted: the list has moved up under the finger,
// and the second tap of a double tap would land on its neighbour.
const SETTLE_MS = 500;

// What a saved agent remembers, as the Android app's MemoriesScreen: accepted or deleted here,
// written and edited on the computer. What was read stays while the link is down, read-only.
@Component
struct MemoriesPage {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  profileId: string = '';
  @State version: number = 0;
  // The entry being accepted or deleted; '' for none.
  @State busy: string = '';
  private movedAt: number = 0;
  private session: Session | null = null;
  private unsubscribe: (() => void) | null = null;
  private pathStack: NavPathStack | null = null;

  aboutToAppear(): void {
    const session = sessionFor(this.getUIContext().getHostContext() as common.UIAbilityContext);
    this.session = session;
    this.unsubscribe = session.subscribe(() => {
      this.version = session.version;
    });
    this.version = session.version;
    session.showMemories(this.profileId);
  }

  aboutToDisappear(): void {
    if (this.unsubscribe !== null) this.unsubscribe();
    this.live().hideMemories(this.profileId);
  }

  private live(): Session {
    if (this.version < 0 || this.session === null) {
      this.session = sessionFor(this.getUIContext().getHostContext() as common.UIAbilityContext);
    }
    return this.session;
  }

  private online(): boolean {
    return this.live().status === 'online';
  }

  private operates(): boolean {
    return this.online() && this.live().canOperate();
  }

  private list(): MemoryList | null {
    return this.live().memoriesOf(this.profileId);
  }

  private memories(): Memory[] {
    const list = this.list();
    return list === null ? [] : list.memories;
  }

  private agentName(): string {
    const agents = this.live().agents;
    const found = agents === null ? undefined : agents.find((each: AgentProfile) => each.id === this.profileId);
    return found === undefined ? '' : found.name;
  }

  private async act(memory: Memory, accepts: boolean): Promise<void> {
    if (this.busy.length > 0 || Date.now() - this.movedAt < SETTLE_MS) return;
    confirmTap();
    this.busy = memory.id;
    if (accepts) await this.live().acceptMemory(this.profileId, memory.id);
    else await this.live().removeMemory(this.profileId, memory.id);
    this.movedAt = Date.now();
    this.busy = '';
  }

  private askToDelete(memory: Memory): void {
    const computer = this.live().current;
    this.getUIContext().showAlertDialog({
      title: say('memory_delete_confirm'),
      message: memory.text,
      primaryButton: { value: $r('app.string.close'), action: () => {} },
      secondaryButton: {
        value: say('memory_delete'),
        fontColor: this.colors.danger,
        action: () => {
          // Not on another computer the phone switched to meanwhile.
          if (this.live().current === computer) this.act(memory, false);
        }
      }
    });
  }

  private reconnect(): void {
    const session = this.live();
    if (session.status === 'online') session.readMemories(this.profileId);
    else if (session.current !== null) session.connect(session.current);
  }

  @Builder
  Muted(text: string) {
    Text(text)
      .fontSize(Type.rowSub.size)
      .lineHeight(Type.rowSub.line)
      .fontColor(this.colors.textMuted)
      .width('100%')
  }

  @Builder
  Entry(memory: Memory, first: boolean) {
    Column() {
      RowDivider(first, ROW_PADDING, this.colors.border)
      Column({ space: Space.xs }) {
        Text(memory.text)
          .fontSize(Type.rowSub.size + 1)
          .lineHeight(Type.rowTitle.line)
          .fontColor(this.colors.text)
          .copyOption(CopyOptions.LocalDevice)
          .width('100%')
        if (replacesText(this.memories(), memory).length > 0) {
          Text(replacesText(this.memories(), memory))
            .fontSize(Type.meta.size)
            .lineHeight(Type.meta.line)
            .fontColor(this.colors.waiting)
            .width('100%')
        }
        if (memory.quote !== null) {
          Text(say('memory_quote', memory.quote))
            .fontSize(Type.meta.size)
            .lineHeight(Type.meta.line)
            .fontColor(this.colors.textMuted)
            .width('100%')
        }
        Row({ space: Space.sm }) {
          Text(memoryMeta(this.memories(), memory, Date.now()))
            .fontSize(Type.meta.size)
            .fontColor(this.colors.text3)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
          if (this.operates()) {
            SmallButton({ label: say('memory_delete'), disabled: this.busy.length > 0, onTap: () => this.askToDelete(memory) })
            if (memory.pending) {
              SmallButton({ label: say('memory_accept'), primary: true, busy: this.busy === memory.id, disabled: this.busy.length > 0, onTap: () => {
                this.act(memory, true);
              } })
            }
          }
        }
        .width('100%')
        .constraintSize({ minHeight: 36 })
      }
      .width('100%')
      .padding({ left: ROW_PADDING, right: ROW_PADDING, top: Space.md, bottom: Space.sm })
    }
    .width('100%')
  }

  @Builder
  Entries(section: MemorySection) {
    ForEach(section.memories, (memory: Memory, index: number) => {
      this.Entry(memory, index === 0)
    }, (memory: Memory, index: number) => `${index === 0}:${JSON.stringify(memory)}:${replacesText(this.memories(), memory).length}`)
  }

  build() {
    NavDestination() {
      Scroll() {
        Column({ space: Space.lg }) {
          LinkBanner({
            status: this.live().status,
            onRetry: () => this.reconnect(),
            onPair: () => {
              if (this.pathStack !== null) this.pathStack.pushPathByName('pair', '');
            }
          })
          if (this.online() && !this.live().memoriesSupported()) {
            this.Muted(say('memories_unsupported'))
          } else if (this.online() && this.live().memoriesError(this.profileId) !== null) {
            Text(this.live().memoriesError(this.profileId))
              .fontSize(Type.rowSub.size)
              .fontColor(this.colors.danger)
              .width('100%')
            ActionButton({ label: say('retry'), compact: true, onTap: () => this.reconnect() })
          } else if (this.online() && this.list() === null) {
            this.Muted(say('memories_loading'))
          }
          if (this.list() !== null && !this.list()!.enabled) {
            this.Muted(say('memories_off'))
          }
          if (this.list() !== null && this.memories().length === 0) {
            EmptyState({ icon: $r('sys.symbol.book_pages'), title: say('memories_none'), body: say('memories_none_hint') })
          }
          ForEach(memorySections(this.memories()), (section: MemorySection) => {
            ListGroup({ title: section.title, count: section.memories.length, footer: section.note }) {
              this.Entries(section)
            }
          }, (section: MemorySection) => `${JSON.stringify(section)}:${this.busy}:${this.operates()}`)
          if (this.online() && this.live().access() === 'view' && this.memories().length > 0) {
            this.Muted(say('view_only'))
          }
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding({ left: Space.inset, right: Space.inset, top: Space.sm, bottom: Space.xxl })
      }
      .width('100%')
      .height('100%')
      .align(Alignment.Top)
      .scrollBar(BarState.Off)
      .edgeEffect(EdgeEffect.Spring)
    }
    .title(this.agentName().length > 0 ? { main: say('memories'), sub: this.agentName() } : say('memories'))
    .backgroundColor(this.colors.bg)
    .onReady((context: NavDestinationContext) => {
      this.pathStack = context.pathStack;
    })
  }
}
