import { PALETTE_KEY, Radius, Space, Type, currentColors } from '../common/Theme';
import { PaletteColors } from '../model/palettes';
import { isMarkdownDocument } from '../model/document-layout';
import { isSvg, previewFileName } from '../model/preview';
import { say } from '../model/words';
import { tap } from '../platform/Haptics';

// A page or an SVG an agent showed: what it is called over its file's name, and 查看 to open it.
@Component
export struct PreviewCard {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  @Prop path: string = '';
  // '' where the agent gave none: the file's name stands for it.
  @Prop title: string = '';
  onOpen: (title: string) => void = () => {};

  private name(): string {
    return this.title.length > 0 ? this.title : previewFileName(this.path);
  }

  build() {
    Row({ space: Space.md }) {
      Column() {
        SymbolGlyph(isSvg(this.path) ? $r('sys.symbol.picture') : isMarkdownDocument(this.path) ? $r('sys.symbol.doc_plaintext') : $r('sys.symbol.worldclock'))
          .fontSize(18)
          .fontColor([this.colors.textMuted])
      }
      .width(36)
      .height(36)
      .justifyContent(FlexAlign.Center)
      .borderRadius(Radius.tile)
      .backgroundColor(this.colors.raised)
      Column({ space: 2 }) {
        Text(this.name())
          .fontSize(Type.rowTitle.size)
          .lineHeight(Type.rowTitle.line)
          .fontWeight(Type.rowTitle.weight)
          .fontColor(this.colors.text)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        if (this.title.length > 0) {
          Text(previewFileName(this.path))
            .fontSize(Type.meta.size)
            .lineHeight(Type.meta.line)
            .fontColor(this.colors.textMuted)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)
      Text($r('app.string.preview_open'))
        .fontSize(Type.rowSub.size)
        .fontWeight(600)
        .fontColor(this.colors.accent)
    }
    .width('100%')
    .padding(Space.md)
    .borderRadius(Radius.md)
    .border({ width: 1, color: this.colors.border })
    .stateStyles({ pressed: { .backgroundColor(this.colors.press) }, normal: { .backgroundColor(Color.Transparent) } })
    .accessibilityGroup(true)
    .accessibilityText(say('preview_open_named', this.name()))
    .onClick(() => {
      tap();
      this.onOpen(this.name());
    })
  }
}
