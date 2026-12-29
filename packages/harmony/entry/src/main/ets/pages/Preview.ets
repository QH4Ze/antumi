import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { PreviewPage, Session } from '../session/session';
import { PreviewRoute, previewMayLoad } from '../model/preview';
import { isMarkdownDocument, laidOutAsMarkdown, withoutBom } from '../model/document-layout';
import { textPages } from '../model/text-pages';
import { MarkdownView } from '../common/MarkdownView';
import { sessionFor } from '../common/SessionPage';
import { MARKDOWN_KEY, MarkdownLook, PALETTE_KEY, Space, Type, currentColors, currentMarkdown } from '../common/Theme';
import { PaletteColors } from '../model/palettes';
import { ActionButton, IconButton } from '../common/Ui';
import { say } from '../model/words';

const TITLE_BAR_HEIGHT = 56;

// WebRTC goes to any server a page names, past both blockNetwork and the document's policy, so it
// is taken away before a script runs, in each frame.
const NO_WEBRTC = 'delete globalThis.RTCPeerConnection;delete globalThis.webkitRTCPeerConnection';

@Builder
export function PreviewBuilder(name: string, param: Object) {
  if (param instanceof PreviewRoute) {
    PreviewDestination({ route: param })
  }
}

// A page or an SVG an agent showed, or a Markdown document it wrote, full screen. Reloading reads the file again, as the agent may
// have written it since.
@Component
struct PreviewDestination {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  route: PreviewRoute = new PreviewRoute('', '', '', '', '');
  // null while it is on its way.
  @State page: PreviewPage | null = null;
  // Bumped by each load and on leaving, so that only the last one asked for is shown.
  private asked: number = 0;
  private session: Session | null = null;

  aboutToAppear(): void {
    this.session = sessionFor(this.getUIContext().getHostContext() as common.UIAbilityContext);
    this.load();
  }

  aboutToDisappear(): void {
    this.asked += 1;
  }

  private async load(): Promise<void> {
    if (this.session === null) return;
    this.asked += 1;
    const mine = this.asked;
    this.page = null;
    const page = await this.session.previewPage(this.route, () => this.asked === mine);
    if (page !== null && this.asked === mine) this.page = page;
  }

  @Builder
  Actions() {
    Row() {
      IconButton({ icon: $r('sys.symbol.arrow_clockwise'), label: say('preview_reload'), onTap: () => {
        this.load();
      } })
    }
    .height(TITLE_BAR_HEIGHT)
    .padding({ right: Space.md })
  }

  build() {
    NavDestination() {
      Column() {
        if (this.page === null) {
          Column({ space: Space.md }) {
            LoadingProgress()
              .width(28)
              .height(28)
              .color(this.colors.text3)
            Text($r('app.string.preview_loading'))
              .fontSize(Type.rowSub.size)
              .fontColor(this.colors.textMuted)
          }
          .width('100%')
          .layoutWeight(1)
          .justifyContent(FlexAlign.Center)
        } else if (this.page.failure.length > 0) {
          Column({ space: Space.lg }) {
            Text(this.page.failure)
              .fontSize(Type.rowSub.size + 1)
              .lineHeight(20)
              .fontColor(this.colors.textMuted)
              .textAlign(TextAlign.Center)
            ActionButton({ label: say('retry'), compact: true, onTap: () => {
              this.load();
            } })
          }
          .width('100%')
          .layoutWeight(1)
          .padding({ left: Space.xxl, right: Space.xxl })
          .justifyContent(FlexAlign.Center)
        } else {
          if (this.page.omitted > 0) {
            Text(say('preview_omitted', this.page.omitted))
              .fontSize(Type.meta.size)
              .lineHeight(Type.meta.line)
              .fontColor(this.colors.text3)
              .width('100%')
              .padding({ left: Space.inset, right: Space.inset, top: Space.xs, bottom: Space.sm })
          }
          if (isMarkdownDocument(this.route.path)) {
            DocumentBody({ path: this.route.path, text: withoutBom(this.page.text) })
              .layoutWeight(1)
          } else {
            PreviewWeb({ html: this.page.text, onStopped: () => {
              this.page = { text: '', omitted: 0, failure: say('preview_stopped') };
            } })
              .layoutWeight(1)
          }
        }
      }
      .width('100%')
      .height('100%')
    }
    .title(this.route.title, { barStyle: BarStyle.STANDARD })
    .menus(this.Actions())
    .backgroundColor(this.colors.bg)
  }
}

// A Markdown document, laid out by the app: nothing in it runs or loads.
@Component
struct DocumentBody {
  @StorageProp(PALETTE_KEY) colors: PaletteColors = currentColors();
  path: string = '';
  text: string = '';

  build() {
    Scroll() {
      Column() {
        if (laidOutAsMarkdown(this.path, this.text)) {
          MarkdownView({ text: this.text })
        } else {
          ForEach(textPages(this.text), (page: string) => {
            Text(page)
              .fontSize(Type.rowSub.size + 1)
              .lineHeight(Type.rowTitle.line)
              .fontColor(this.colors.text)
              .copyOption(CopyOptions.LocalDevice)
              .width('100%')
          }, (_: string, index: number) => `${index}`)
        }
      }
      .width('100%')
      .padding({ left: Space.inset, right: Space.inset, top: Space.sm, bottom: Space.xxl })
    }
    .width('100%')
    .align(Alignment.Top)
  }
}

// The agent's page, run apart from everything else: it gets no storage, no files, no network, no
// device and no way to another page. The document core sends holds it in a sandboxed frame under a
// policy that says the same; this web view is the second lock, should that one fail.
@Component
struct PreviewWeb {
  @StorageProp(MARKDOWN_KEY) look: MarkdownLook = currentMarkdown();
  html: string = '';
  onStopped: () => void = () => {};
  private controller: webview.WebviewController = new webview.WebviewController();
  private downloads: webview.WebDownloadDelegate = new webview.WebDownloadDelegate();
  private opened: boolean = false;

  private start(): void {
    this.downloads.onBeforeDownload((item: webview.WebDownloadItem) => item.cancel());
    try {
      this.controller.setDownloadDelegate(this.downloads);
      // With a data: base the document is of no origin, and is taken as it is rather than URL-encoded.
      this.controller.loadData(this.html, 'text/html', 'UTF-8', 'data:text/html', '');
    } catch (error) {
      console.error(`[antumi] preview not loaded: ${JSON.stringify(error)}`);
      this.onStopped();
    }
  }

  // true keeps the web view where it is.
  private stays(request: WebResourceRequest): boolean {
    if (!previewMayLoad(request.getRequestUrl(), request.isMainFrame(), this.opened)) return true;
    if (request.isMainFrame()) this.opened = true;
    return false;
  }

  build() {
    Web({ src: '', controller: this.controller, incognitoMode: true })
      .width('100%')
      .height('100%')
      .onControllerAttached(() => this.start())
      .javaScriptAccess(true)
      .fileAccess(false)
      .domStorageAccess(false)
      .databaseAccess(false)
      .geolocationAccess(false)
      // Not onlineImageAccess(false) too: it also keeps out the data: pictures the page carries.
      .blockNetwork(true)
      .runJavaScriptOnDocumentStart([{ script: NO_WEBRTC, scriptRules: ['*'] }])
      .mixedMode(MixedMode.None)
      .multiWindowAccess(false)
      .allowWindowOpenMethod(false)
      .mediaPlayGestureAccess(true)
      .enableAutoFill(false)
      .onLoadIntercept((event: OnLoadInterceptEvent) => this.stays(event.data))
      // Asked only of what a page starts, never of the document handed over.
      .onOverrideUrlLoading(() => true)
      .onAlert((event: OnAlertEvent) => {
        event.result.handleCancel();
        return true;
      })
      .onConfirm((event: OnConfirmEvent) => {
        event.result.handleCancel();
        return true;
      })
      .onPrompt((event: OnPromptEvent) => {
        event.result.handleCancel();
        return true;
      })
      .onBeforeUnload((event: OnBeforeUnloadEvent) => {
        event.result.handleCancel();
        return true;
      })
      .onPermissionRequest((event: OnPermissionRequestEvent) => event.request.deny())
      .onScreenCaptureRequest((event: OnScreenCaptureRequestEvent) => event.handler.deny())
      .onGeolocationShow((event: OnGeolocationShowEvent) => event.geolocation.invoke(event.origin, false, false))
      .onShowFileSelector((event: OnShowFileSelectorEvent) => {
        event.result.handleFileList([]);
        return true;
      })
      .onRenderExited(() => this.onStopped())
      .zoomAccess(true)
      .zoomControlAccess(false)
      .darkMode(this.look.dark ? WebDarkMode.On : WebDarkMode.Off)
      .backgroundColor(this.look.dark ? Color.Black : Color.White)
  }
}
