import { ChatImage } from '../model/chat';
import { ReplyImageRef } from '../model/reply-images';
import { Session } from '../session/session';
import { ChatImageView } from './ChatImageView';
import { PALETTE_KEY, Radius, Space, currentColors } from './Theme';
import { PaletteColors } from '../model/palettes';

// A local picture a reply links, under the words that link it. Its size is known only once core
// has found it; one core will not give shows nothing, for the words already say what it was.
@Component
export struct ReplyImageView {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  session: Session | null = null;
  source: ReplyImageRef | null = null;
  @Prop @Watch('onOnline') online: boolean = false;
  @State picture: ChatImage | null = null;
  @State refused: boolean = false;
  @State failed: boolean = false;
  private loading: boolean = false;

  aboutToAppear(): void {
    this.show();
    if (this.picture === null && !this.refused) this.load();
  }

  private onOnline(): void {
    if (this.online && this.failed) this.load();
  }

  private show(): void {
    if (this.session === null || this.source === null) return;
    const known = this.session.replyImageInfo(this.source);
    this.refused = known === null;
    this.picture = known ?? null;
  }

  private async load(): Promise<void> {
    if (this.session === null || this.source === null || this.loading) return;
    this.loading = true;
    this.failed = false;
    const answered = await this.session.findReplyImage(this.source);
    this.loading = false;
    this.failed = !answered;
    if (answered) this.show();
  }

  build() {
    Column() {
      if (this.picture !== null) {
        ChatImageView({ picture: this.picture, session: this.session, source: this.source })
      } else if (!this.refused) {
        Stack() {
          if (this.failed) {
            Text($r('app.string.image_unavailable'))
              .fontSize(12)
              .fontColor(this.colors.textMuted)
          } else {
            LoadingProgress()
              .width(24)
              .height(24)
              .color(this.colors.textMuted)
          }
        }
        .width(220)
        .height(64)
        .borderRadius(Radius.md)
        .backgroundColor(this.colors.raised)
        .accessibilityText(this.failed ? $r('app.string.image_unavailable') : $r('app.string.chat_image'))
        .onClick(() => {
          if (this.failed) this.load();
        })
      }
    }
    .margin({ top: this.refused ? 0 : Space.sm })
  }
}
