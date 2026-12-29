# 网页访问

在浏览器里使用 Antumi 桌面端的界面。后端常驻在一台机器上时，换一台电脑也能看会话、处理审批、改配置（[#179](https://github.com/flyhero/antumi/issues/179)）。

默认关闭。在设置 → 网页访问里打开，生成一条登录链接，用浏览器打开就登录了；配对过手机的，也可以在浏览器里打开地址，用手机扫码登录。

## 范围

| 有 | 不做 |
|---|---|
| 会话、任务、审批、diff、Git、文件、终端、设置、插件页、Agent 生成的预览 | 内置浏览器（标签页在桌面端里） |
| 本机访问；经 SSH 隧道、Tailscale 或 HTTPS 反向代理远程访问，代理可以在局域网的另一台机器上 | 局域网里直接用 `http://IP` 打开 |
| 后端在本机、WSL 或 SSH 服务器上都能开 | 不装桌面端的独立服务器包、Docker 镜像（以后） |
| 按电脑宽度排版 | 手机宽度的排版；手机请用 App |

桌宠、灵动岛、独立面板窗口、壁纸、语音输入、朗读、应用更新、在访达中显示、用其他应用打开，都需要桌面端，网页上不显示。

## 在浏览器和主机间传文件

- 上传到主机：在会话输入框点「＋ → 上传文件」，也可以拖入文件。普通文件单个最多 100 MiB，传完后输入框会插入主机上的文件引用，确认后再发送。图片沿用图片附件流程。
- 下载到浏览器：点击回复中文件链接旁的下载图标（指向某一行的代码引用没有图标，用右键菜单），或在文件面板、文件右键菜单中选择「下载文件」。下载的是主机上已保存的内容，单个最多 100 MiB。文件仍在变化时请等它写完再试。
- 下载走已登录的 `files.readBytes`，上传走 `/api/drops`。不生成公开地址。

## 结构

```
浏览器 ── http://localhost 或 https ──▶ 网页网关（core 的子进程，默认只听 127.0.0.1）
                                         ├ 界面文件
                                         ├ /rpc     WebSocket，原样转发到 core
                                         └ /api /frame /files   登录、预览、图片、上传
                                                │ JSON-RPC over WebSocket（127.0.0.1 + token）
                                                ▼
                                              core
```

- 网关是 core 用 `fork` 起的第三个子进程（`core/src/web-gateway-main.ts`），做法和手机网关一样：关掉开关，端口随进程消失；它解析外来数据时崩溃，不会带走 core。它和 core 是同一个系统用户，拿着 core 的 token，所以这不是权限隔离。
- 网关默认只听 `127.0.0.1`，反向代理、`tailscale serve` 和 SSH 隧道都从本机连它。代理在局域网的另一台机器上时，打开「允许局域网内的代理连接」（`lanProxy`），网关改听 `0.0.0.0`，见[代理在另一台机器上](#代理在另一台机器上)。
- 规则在 core（`web-access-service.ts`）：开关、设备、登录、能调用什么。网关只核对 token 的哈希和请求来源。
- 界面是桌面端的同一份构建，多一个入口 `web.html`，和 `index.html` 共用代码块。入口先装好 `window.antumi`，再加载 `main.tsx`，所以界面其余部分不知道自己在浏览器里。

## 为什么只支持 localhost 和 HTTPS

- 局域网上的 `http://192.168.x.x` 不是安全上下文，浏览器不给 `crypto.randomUUID` 和剪贴板接口，界面到处在用。
- 就算在 WebSocket 里再加一层加密，页面代码本身仍是明文传来的，路上的人可以换掉它。
- 三种远程用法：
  - SSH 隧道：`ssh -N -L 7840:127.0.0.1:7840 user@server`，再打开 `http://localhost:7840`。本地端口可以换。
  - Tailscale：`tailscale serve --bg 7840`，把它给出的 `https://…ts.net` 填进「外部地址」。
  - 反向代理：Caddy 写 `reverse_proxy 127.0.0.1:7840`；nginx 要转发 WebSocket，并保留 `Host`（`proxy_set_header Host $host`）。地址同样填进「外部地址」。

### 代理在另一台机器上

例如 Antumi 在 `192.168.1.3`，内网穿透装在 `192.168.1.4`：

1. 在 `192.168.1.3` 打开「允许局域网内的代理连接」，系统防火墙询问时允许。
2. 穿透的目标填 `192.168.1.3:7840`，要支持 WebSocket 并保留原始 `Host`。
3. 把浏览器里用的 `https://` 地址（有端口也要写）填进「外部地址」。

- 默认关闭。打开后，局域网里的设备都能连到这个端口，挡住它们的是来源检查和登录；代理到网关这一段是明文，能抓包的人可以拿到登录凭证，所以只适合可信的网络。
- 从别的机器来的请求只认「外部地址」，用 `http://192.168.1.3:7840` 打开或自称 `localhost` 都回 403。
- 不想有明文的一段，就不开它，在代理那台机器上运行 `ssh -N -L 7840:127.0.0.1:7840 user@192.168.1.3`，穿透的目标填代理本机的 `127.0.0.1:7840`。

## 登录

1. 桌面端调 `web.beginSignIn`，拿到一次性登录码，5 分钟有效，再生成一次旧的就作废。链接是 `<地址>/#sign-in=<码>`：码在 `#` 后面，浏览器不会发出去，代理的日志里不会有。
2. 页面把码发到 `/api/sign-in`，换来一个随机 token 和设备 ID，存在 `localStorage`，并从地址栏去掉登录码。
3. core 只存 token 的 SHA-256，写在 `<home>/web-access.json`（0600）。
4. 30 天没用过的登录失效，一直连着的不算没用过。设置里能看到每个浏览器、是否在线，并单独撤销，撤销立刻断开它。

### 扫码登录

人不在电脑前时没法生成链接，所以已配对的手机也能放一个浏览器进来。它只解决登录，浏览器仍要能打开这个地址。

1. 登录页向 `/api/scan` 要一个登录请求，得到 8 位数字、二维码内容和一个随机 token。token 只留在页面里，这时还没有用。二维码是 `antumi://web?c=<电脑 ID>&code=<数字>`，电脑 ID 由电脑公钥算出（`mobileDeviceId`），手机配对了几台电脑时据此问对的那台。
2. 手机在 我的 → 扫码登录网页 里扫码，或手动输入数字，用 `web.scanRequest` 问 core，显示是哪个浏览器、打开的是哪个地址。用系统相机扫也会打开 App，但只到确认这一步（鸿蒙版不行，只能在 App 里扫）。
3. 用户点「允许登录」，手机调 `web.answerScan`，core 才把这个 token 的哈希存成一个新设备，并记下是哪台手机同意的（设置里能看到）。
4. 页面一直在等 `/api/scan/wait`（每次最多 25 秒，手机回答时立刻返回），得知同意后开始用自己的 token。

几条规则：

- 数字不是凭证：看到它的人没有配对过的手机，什么也做不了。要防的是反过来的情况，别人把自己页面上的二维码发给用户扫，所以手机上写明「只在你自己正看着这个网页时允许」。
- 只有「可操作」的手机能同意，只读的不行。登录后的浏览器和桌面端权限一样；可操作的手机本来就能放宽会话权限，所以没有另设开关。
- 请求 3 分钟失效，只能回答一次，只存在内存里，最多 16 个，多了按已拒绝、刚打开、在等手机、手机已扫码的顺序丢，同类先丢最早的。只有配对过的手机能让请求变成已扫码，所以别人多开页面挤不掉手机上正在确认的请求。失效后页面等用户点了才换新的，开着不管的页面不会一直请求。
- 手机访问没开，或没有可操作的手机时，`/api/scan` 回 404，登录页不显示二维码。
- 手机放进来的浏览器，不会随手机解除配对而退出，要在设置里单独撤销。

**不用 cookie**：cookie 不分端口，Agent 在 `localhost:3000` 起的开发服务也会收到发给 `localhost:7840` 的 cookie。`localStorage` 按源隔离，端口不同就读不到。

## 权限

登录的浏览器和桌面端能做的一样，包括开终端，所以登录凭证泄露等于整台机器失守，设置页里写明了这一点。

唯一的限制是不能扩大「谁能连进来」：`web.`、`mobile.`、`wechatRemote.` 开头的方法默认拒绝，只放行 `protocol/src/web-access.ts` 里列出的几个（`webMayCall`）。以后在这几个区域加的方法，不列进去网页就调不了。`mobile.changed` 带着手机配对码，不发给网页。这不是安全边界（网页有终端），是为了不让这些入口出现在网页上。

检查在 `rpc-server.ts`，早于任何 handler。网关建立每条 core 连接时先用 `system.hello` 声明 `client: { kind: 'web', deviceId }`，页面自己随后发的 `system.hello` 不能改变这个身份。

## 请求来源检查

- `Host` 必须是本机名（`localhost`、`127.0.0.1`、`[::1]`，端口不限，只对从本机来的连接有效）或某个外部地址的 host，否则 403。挡住 DNS 重绑定。
- WebSocket 和 `/api` 下的请求，除了 `GET`，都必须带 `Origin`，并且 `Origin` 的 host 和 `Host` 完全相同（含端口）；本机名用 `http`，外部地址必须是登记过的 `https` 源。用 `[::1]` 打开会跳到 `localhost`，因为 CSP 写不了 IPv6 地址。`localhost:3000` 上的页面因此连不进来。`GET /api/session` 可以不带 `Origin`，带了就要对。

## 接口

`Authorization: Bearer <token>` 用于除登录和扫码外的所有 `/api` 请求；没有或无效时回 401。JSON 正文的 schema 在 `protocol/src/web-access.ts`。

| 请求 | 说明 |
|---|---|
| `GET /` | `web.html`，不缓存。响应头带 CSP、`frame-ancestors 'none'`、`nosniff`、`no-referrer` |
| `GET /assets/…` | 文件名带哈希，长期缓存；压缩后的结果留在内存里 |
| `POST /api/sign-in` `WebSignInRequest` | 200 `WebSignedIn`；登录码不对或过期回 403 |
| `POST /api/scan` `WebScanOpenRequest` | 200 `WebScanOpened`；没有手机能同意时回 404 |
| `POST /api/scan/wait` `WebScanWaitRequest` | 200 `WebScanAnswer`：`waiting`（再问一次）、`allowed`、`refused`、`expired` |
| `GET /api/session` | 200 `WebSession`。页面每次连接前都先问它 |
| `POST /api/frames` | 登记一个预览页，200 `WebFrame`，`url` 是 `/frame/<id>/…` 形式的路径。正文是 `WebFrameRequest`：`{ kind: 'preview', conversationId, path }`、`{ kind: 'document', document }` 或 `{ kind: 'plugin', page: PluginPageFiles }`，再加 `pageId`（见下） |
| `DELETE /api/frames/<id>` | 去掉它，204 |
| `POST /api/drops?name=<文件名>` | 正文是文件原始内容，最多 100MB，存到 `<home>/drops/<uuid>/<名字>`，200 `{ path }`；太大回 413 |
| `GET /frame/<id>/<路径>` | 预览页的内容，不带凭证，靠 `id` 猜不到 |
| `GET <WebSession.files>/<绝对路径>` | 后端磁盘上的图片，只给图片类型，最多 32MB |
| `WS /rpc` | 子协议 `antumi-web`、`antumi-token.<token>`、`antumi-page.<页面 ID>`，只回 `antumi-web`。浏览器支持时用 permessage-deflate 压缩 1KB 以上的消息，每条单独压缩，不留上一条的内容；大小上限按解压后算 |

页面 ID 是每次加载页面时生成的 UUID。预览页记在它名下，它的 WebSocket 都断开 5 分钟后清掉。每个页面登记的内容合计不超过 32MB、256 个，超过回 413。会话的预览文件由网关以这个浏览器的身份向 core 读（`previews.read`），能读哪些由 core 决定。

token 无效时，WebSocket 握手回 401，不升级。

## 预览怎么隔离

桌面端用 Electron 的自定义协议给每个预览一个独立的源。浏览器里没有这个办法，预览和界面同源，所以靠下面几条：

- `/frame/` 和 `/files/` 的响应都带 `Content-Security-Policy: sandbox …`。就算有人把预览地址直接在新标签页里打开，页面也没有源，读不到 `localStorage` 里的 token。
- 预览的 CSP 沿用桌面端的内容，只把协议名换成 `<源>/frame/<id>/`：不联网，只能读自己登记的文件。
- 界面页的 CSP 有 `frame-src <源>/frame/`，预览页自己跳到别的网址会被浏览器拦下，不能借跳转把内容带出去。
- 沙箱里的页面没有源，模块脚本和字体要跨源许可，所以 `/frame/` 带 `Access-Control-Allow-Origin: *`；`/files/` 不带。
- 单个图片的地址只给图片，不给 HTML；SVG 当图片用时不会执行脚本。地址里的密钥由设备 ID 和 `web-access.json` 里的一个随机密钥算出，重启后不变，撤销设备后失效。

## 版本

界面文件和 core 必须是同一个版本：构建时写一份 `web-build.json`（`{ version, build }`），core 核对 `version`，不一致就是 `missing-files`。

- 打包的桌面端：文件在 `Resources/renderer`，和 `backend/` 挨着，桌面窗口也从这里加载，不另存一份。不用 `asarUnpack`：electron-builder 会把每个文件名拼进一个匹配模式，文件太多就打不了包。
- 从源码运行：用 `packages/desktop/out/renderer`，要先 `pnpm build`。
- 后端在别的机器上：安装包里不为此多带文件。打开开关后，状态变成 `missing-files`，桌面端把自己的界面文件送过去（SSH 用现有的传文件通道，放在 `~/.antumi/web-files/`；WSL 直接读应用目录），再调 `web.provideFiles`。应用更新后第一次连上时再送一次。

后端更新后，开着的标签页还是旧界面。页面每次重连先看 `/api/session` 的 `build`，和自己的不一样就提示刷新，不自动刷新，免得丢掉没发出去的内容。第一版没有 service worker，不做离线缓存。

## 已知限制

- 浏览器占用的快捷键（如 `Ctrl+W`、`Ctrl+T`）到不了界面和终端。
- 界面偏好存在各个浏览器里，和桌面端互不影响。
- 需要在本机弹窗登录的 Agent 账号，要在后端那台机器上登录。

## 验证情况

2026-12-23 验证过，除注明外都是 macOS 上的真实 core 和 daemon：

| 场景 | 结果 |
|---|---|
| 登录、退出、撤销后重新登录、更新提示 | 通过（Chrome） |
| 会话回复、审批、终端、Git、Agent 预览、插件页 | 通过（Chrome 和 WebKit；Claude Code 接模拟的模型服务） |
| Firefox 登录、终端、预览隔离 | 通过（Linux） |
| 预览和插件页读不到 `localStorage`、连不了网，单独打开也一样 | 通过 |
| 别的端口上的页面读接口、连 WebSocket、嵌入界面；伪造 `Host`；登录码用两次 | 都被拒绝 |
| 浏览器通知：页面不在前台时提醒，点开到对应会话 | 通过（Chrome，焦点是模拟的） |
| 桌面端经 SSH 连 Linux 后端（容器里的 sshd），打开开关后自动送界面文件 | 通过；服务器上的文件版本不对时，重连后自动重送 |
| 经 HTTPS 反向代理（Caddy，自签证书）和换了本地端口的 SSH 隧道使用 | 通过 |
| 打包的应用：窗口正常，网关能找到界面文件 | macOS、Linux（arm64）通过；Windows 只核对了包里的文件 |
| 手机扫码登录：扫码、输入数字、拒绝、失效、只读手机、没配对的电脑、撤销后重新登录 | 通过（Chrome 和安卓模拟器，二维码经虚拟相机拍到）；iOS 没有验证 |
| 鸿蒙版扫码登录：确认、输入数字、拒绝、已用过的码、只读手机、没配对的电脑、断线后恢复、在配对页扫到网页的码 | 通过（鸿蒙模拟器）。二维码内容是直接交给 App 的，数字用实体按键输入；系统扫码界面和软键盘没有验证 |
| 在 Windows 上运行，WSL，正式版 Safari，真实的 Tailscale | 没有验证 |

## 以后

1. 不装桌面端就能部署的服务器包和 Docker 镜像，用命令行生成登录链接。
2. 服务器上开发服务（`localhost:3000`）的预览。
3. 手机宽度的排版。
4. 首屏瘦身：主 JS 压缩后约 2.9MB。
