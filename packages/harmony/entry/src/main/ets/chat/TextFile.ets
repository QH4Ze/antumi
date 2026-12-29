import { PALETTE_KEY, Space, Type, currentColors } from '../common/Theme';
import { FileCard } from '../common/FileCard';
import { MarkdownView } from '../common/MarkdownView';
import { laidOutAsMarkdown } from '../model/document-layout';
import { SheetBody, sheetOptions } from '../common/Sheet';
import { DiscussionTextFile } from '../model/discussion';
import { PaletteColors } from '../model/palettes';
import { textPages } from '../model/text-pages';
import { say } from '../model/words';
import { TextFileRead } from '../session/discussions';
import { Session } from '../session/session';
import { LOCKED_KEY } from '../platform/AppLock';
import { tap } from '../platform/Haptics';

// A text file sent in a group chat, as the Android app's discussion-files.tsx: a card in the post,
// which opens a sheet that reads it from the computer.

@Component
export struct TextFileCard {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  @StorageProp(LOCKED_KEY) locked: boolean = false;
  file: DiscussionTextFile | null = null;
  postId: string = '';
  discussionId: string = '';
  session: Session | null = null;
  @State open: boolean = false;

  private name(): string {
    return this.file !== null ? this.file.name : '';
  }

  @Builder
  Reader() {
    SheetBody() {
      TextFileText({ name: this.name(), fileId: this.file !== null ? this.file.id : '', postId: this.postId, discussionId: this.discussionId, session: this.session })
    }
  }

  build() {
    Column() {
      FileCard({ name: this.name(), detail: say('text_file') })
    }
    .onClick(() => {
      tap();
      this.open = true;
    })
    .bindSheet(this.open && !this.locked, this.Reader(), sheetOptions(this.name(), this.colors, true, () => {
      this.open = false;
    }))
  }
}

@Component
struct TextFileText {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  name: string = '';
  fileId: string = '';
  postId: string = '';
  discussionId: string = '';
  session: Session | null = null;
  @State read: TextFileRead | null = null;
  @State failed: boolean = false;
  private reading: boolean = false;
  private wasOnline: boolean = false;
  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    const session = this.session;
    if (session === null) return;
    this.wasOnline = session.status === 'online';
    // What was read stays through a dropped link; a read that failed is tried again on the next.
    this.unsubscribe = session.subscribe(() => {
      const online = session.status === 'online';
      const back = online && !this.wasOnline;
      this.wasOnline = online;
      if (back) this.load();
    });
    this.load();
  }

  aboutToDisappear(): void {
    if (this.unsubscribe !== null) this.unsubscribe();
  }

  private async load(): Promise<void> {
    if (this.reading || this.read !== null || this.session === null) return;
    this.reading = true;
    this.failed = false;
    const result = await this.session.discussions.readText(this.discussionId, this.postId, this.fileId);
    this.reading = false;
    this.read = result;
    this.failed = result === null;
  }

  // A Markdown file cut short may end inside a table or a fence, so it is shown as it is written.
  private markdown(): boolean {
    return this.read !== null && !this.read.cut && laidOutAsMarkdown(this.name, this.read.text);
  }

  private pages(): string[] {
    return this.read !== null ? textPages(this.read.text) : [];
  }

  @Builder
  Note(text: string) {
    Text(text)
      .fontSize(Type.rowSub.size)
      .lineHeight(Type.rowSub.line)
      .fontColor(this.colors.textMuted)
      .textAlign(TextAlign.Center)
      .width('100%')
      .padding(Space.md)
  }

  build() {
    Column({ space: Space.sm }) {
      if (this.failed) {
        this.Note(say('text_file_failed'))
      } else if (this.read === null) {
        LoadingProgress()
          .width(28)
          .height(28)
          .color(this.colors.textMuted)
          .margin(Space.xl)
      } else if (this.markdown()) {
        MarkdownView({ text: this.read.text })
      } else {
        Column() {
          ForEach(this.pages(), (page: string) => {
            Text(page)
              .fontSize(Type.rowSub.size + 1)
              .lineHeight(Type.rowTitle.line)
              .fontColor(this.colors.text)
              .copyOption(CopyOptions.LocalDevice)
              .width('100%')
          }, (_: string, index: number) => `${index}`)
        }
        .width('100%')
      }
      if (this.read !== null && this.read.cut) {
        this.Note(say('text_file_cut'))
      }
    }
    .width('100%')
  }
}
