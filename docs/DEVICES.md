# 手机模拟器

Antumi 可以在面板里显示并操作这台电脑上的手机模拟器：Android、鸿蒙和 iOS。默认关闭，在「设置 → 手机模拟器」打开。只列模拟器，不碰插着的真机。

## 组成

- **core**（`core/src/devices/device-service.ts`）管设置、授权和 RPC（`devices.*`），设置存在 `~/.antumi/devices/settings.json`。
- **设备进程**（`core/src/devices/device-host-main.ts`）是 core 的子进程，用到时才起，关掉功能就退出，core 不在了它也退出。它找工具和模拟器，持有画面连接，替智能体操作。
- **面板**拿 `devices.open` 给的地址直接连设备进程的回环 WebSocket（只绑 `127.0.0.1`，地址里带随机令牌，随这台模拟器的画面会话失效，并检查 Origin），画面不经过 core。因此只有 core 就在这台电脑上时能用；网页访问和远程主机上不显示。
- 每个平台一个驱动，接口在 `core/src/devices/driver.ts`，登记在 `drivers.ts`；没登记的平台不出现。

## 生命周期

- 打开功能也不会让 core 启动时做任何事：第一次有客户端问 `devices.status` 才起设备进程，之后 10 分钟没有画面、没有智能体在用就停掉。不轮询：问状态、打开、关机、画面断开时各重新查一次。
- 模拟器独立运行，设备进程、core 退出或关闭功能都不会关掉它；由 Antumi 启动的带 `startedHere`，只记在内存里，core 重启后就当作用户自己开的。
- 同一台的多个观看者共用一路画面。最后一个离开 5 秒后停流，令牌同时作废；这段时间内可用原地址重连，会重新收到 `screen`、解码配置和关键帧。
- 观看者积压超过 1 MB 就丢帧，等有余量再从关键帧接上，不排队。

## 智能体操作

- 一台模拟器同一时间只归一个会话，直到它 `close`、闲置 10 分钟，或会话被归档、删除。用户 3 秒内碰过画面时，会改变画面的操作回 `device-user-driving`，读取不受影响。
- 快照的 `[ref=eN]` 只在最近一次快照里有效，编号不重用，所以旧的 ref 会报错而不是点到别处。点击、输入、滑动等操作之后直接附上新的快照。
- 坐标按截图的像素给。

## Android

- SDK 依次找：设置里指定的、`ANDROID_HOME`、`ANDROID_SDK_ROOT`、各系统常见目录、`PATH` 上的 `adb`。这几个变量 core 拿不到时，设备进程问一次登录 shell。
- 模拟器以 AVD 名作 id（`android:<avd>`），不用会变的 adb 序列号；只认 `emulator-*`，不碰真机，也从不 `adb kill-server`。
- 启动参数 `-no-window -no-audio -no-boot-anim -no-snapshot-save`，不改用户存下的快照；macOS 和 Windows 加 `-gpu host`，否则无窗口时用软件渲染，帧率减半。启动日志在 `devices/android/emulator-<avd>.log`。
- scrcpy-server 每次连接推到 `/data/local/tmp`，断开后自己删掉，不装应用。没人看画面时智能体只开控制通道。
- 单个按键按键发送；其余文字经剪贴板粘贴，因为模拟器里的中文输入法会改写按键。会占用模拟器的剪贴板。
- 自动旋转打开时，「旋转」转的是模拟器本身（`emu rotate`），否则 Android 会立刻转回去。
- 交给 `adb shell` 的每个词都按设备 shell 的规则加引号（`android-adb.ts` 的 `deviceCommand`）。

## 鸿蒙

- 工具都取自用户自己的 DevEco Studio：先看设置里指定的，再看各系统的常见目录；Linux 没有 DevEco Studio，显示为不支持。
- 模拟器以实例名作 id（`harmony:<名字>`）。hdc 的端口每次可能不同，靠模拟器里的系统参数 `ohos.qemu.hvd.name` 认是哪一台；只看回环地址上的连接，真机不会被读取或操作，也从不执行 `hdc kill`。hdc 出错时照样以 0 退出，要看输出里的 `[Fail]`。
- 启动用 `Emulator -start <名字> -noWindow`，实例目录和镜像目录取自 `Emulator -list -details`。系统镜像没下载的实例启动后会一直卡着，所以先查镜像目录，没有就直接提示。日志在 `devices/harmony/emulator-<名字>.log`。
- 画面、触摸、按键和界面元素都走系统自带的测试服务 uitest。它要加载的 `uitest_agent_*.so` 来自 DevEco Studio 的屏幕镜像插件（`hosScrcpy-*.jar`），是华为的闭源文件：用到时从用户的 DevEco Studio 里读出来，按那个 jar 的路径、大小和修改时间缓存在 `devices/harmony/agents/`，不进仓库也不随应用分发。推到模拟器的 `/data/local/tmp/agent.so`，服务留着不停，因为 DevEco Studio 也可能在用。
- 服务的消息格式见 `harmony-uitest.ts`。画面只在变化时才有，每张是完整的 JPEG，长边最多 1920；积压时只留最新一张。同一时间只能有一路画面。连接断了会自动重连三次。
- 拿不到 agent 时退回截图循环和 `uinput` 命令，能用但慢（拖动时每秒约两张）。
- 文字用 `uitest uiInput text` 写到光标处，不受输入法影响。滚轮换成手指拖动。没有「最近任务」键，用键盘快捷键 Meta+Tab；从底边上滑的手势经常落到主屏幕。没有应用能打开的链接会弹出系统提示，随即关掉。旋转转的是模拟器本身；旋转被锁定时再让屏幕转。
- `ANTUMI_HARMONY_INSTANCES` 可另指一个实例目录，供实测时不碰用户的模拟器。

## iOS

- 只支持 Apple 芯片的 Mac。`simctl` 从用户选用的 Xcode 里直接运行：依次看 `DEVELOPER_DIR`、`xcode-select` 选中的、`/Applications/Xcode.app`，确认其中真有 `simctl` 才算数。从不经过 `/usr/bin/xcrun`，因为没装 Xcode 时它会弹窗让用户安装。许可协议没同意、组件没装完、选中的是命令行工具、一台模拟器都没有，都显示为需要设置。
- 模拟器以 UDID 作 id（`ios:<udid>`），用 `simctl boot` 启动，没有窗口；首次启动要迁移数据，可能几分钟。
- 每台在用的模拟器起一个 serve-sim，是设备进程的子进程，画面和智能体共用；没人用了再留两分钟，重新打开面板就不用等它的三四秒启动。它只监听 `127.0.0.1` 上临时找的空闲端口，带自己的随机令牌；关掉剪贴板、相机、麦克风三项能力。它在期间启动的应用仍会带上它的一个加载库，退出时撤掉。日志在 `devices/ios/simulator-<udid>.log`。
- serve-sim 启动时会让 Xcode 的 Device Hub（旧版是 Simulator）打开这台模拟器的窗口，没有关闭它的选项。启动时用 `--import` 先加载几行自己的代码，让 `/usr/bin/open` 这一条命令不执行；下载的包一个字节都不改。
- 同一段代码盯着标准输入：设备进程不管怎样没了，管道一断 serve-sim 就自行收尾退出。万一还是留下了，下次用同一台时按完整的脚本路径、UDID 和「父进程已不在」三项认出来再停。
- 画面取自 `stream.avcc`，每次连接都从关键帧开始，所以要关键帧就是重新连一次。横屏时帧仍按竖着的手机传，`screen` 事件用 `turn` 说明要顺时针转多少才是正的，尺寸和坐标都按转正后的算。
- 面板里按一个键就发一个键，交给模拟器自己的键盘，是拼音就按拼音走；其余文字，以及智能体输入的全部文字，由 serve-sim 写进模拟器的剪贴板再按 Cmd+V，绕开输入法。
- iOS 16 起应用粘贴别处来的内容要用户同意，外部送进去的按键不算，提示框在模拟器里又弹不出来，结果是什么都没贴上。所以粘贴前用 `simctl privacy grant pasteboard` 允许前台应用，一秒后还原成原来的状态（从模拟器的 `TCC.db` 只读得来，读不出就当没设过）。系统随后显示的「粘贴自」横幅会占住键盘约四秒，这期间的按键全丢；再 `simctl launch` 一次已经在前台的应用，键盘就还回来。「搜索」和主屏幕不能这样打开，只能等横幅过去。
- 应用禁止粘贴的输入框贴不进去，智能体会从操作后的快照里看到。
- 按键只有主屏幕和最近任务，后者是从底边上滑再停住的手势；电源和音量发过去没有反应，所以不提供。
- 模拟器在别处关掉时 serve-sim 会一直给最后一帧，所以盯着模拟器文件夹里的 `device.plist`，有变化就问一次 `simctl`。
- 界面元素来自辅助功能，只有前台应用的；坐标由点换算成截图的像素。截图用 JPEG。

## 平台

| 平台 | 工具 | 画面 | 按需下载 |
|---|---|---|---|
| Android | Android SDK 的 `adb`、`emulator` | scrcpy-server，H.264 | scrcpy-server |
| 鸿蒙 | DevEco Studio 的 `Emulator`、`hdc` | uitest 的 JPEG 流 | 无，从用户的 DevEco 里读 |
| iOS | Xcode 的 `simctl`（仅 Apple 芯片） | `@expo/serve-sim`，H.264 | `@expo/serve-sim` 和 `ws` |

组件从作者发布的地方下载，版本和哈希写死在代码里，对不上就不用；Antumi 不转存，也不跑包里的安装脚本。

## 智能体工具

- 默认关闭。开关在「设置 → Antumi 工具」，手机模拟器页底部的「允许智能体使用模拟器」是同一个设置（`antumiTools.devices`）。MCP 服务只在开关打开、服务某个会话且 `devices.status` 为启用时提供，从 Agent 下次启动起生效。
- 工具（`core/src/mcp-device-tools.ts`）：`device_list`、`device_open`、`device_close`、`device_snapshot`、`device_screenshot`、`device_tap`、`device_type`、`device_swipe`、`device_press`、`device_app`（安装、启动、结束、打开链接）、`device_logs`。MCP 进程记住最后用的模拟器，之后 `id` 可省。
- 只读和计划模式只有列出、快照、截图、日志，这四个也不用审批；其余照浏览器的操作工具处理。
- `device_app` 安装、启动应用和打开链接要用户同意：iOS 模拟器里的应用是这台 Mac 上的进程，链接也不经过内置浏览器的网站确认。会自己审批 MCP 工具的 Agent（如 Claude Code）按用户选的权限模式问；不问的（如 Codex）由 core 在会话里问（`agent-device-apps.ts`），可以只允许这一次，或本会话都允许同一种操作。等了 20 秒没有回答就先回「还没有执行」，用户同意后 10 分钟内用同样的参数再调用一次即可。只管 `device_app` 这一个工具：智能体在屏幕上点应用图标、在模拟器的浏览器里输入网址，仍和其他点按一样不问。
- `device_open` 启动模拟器可能要几分钟，而 Agent 的单次工具调用大约只等一分钟：45 秒没开好就先回「还在启动」，启动继续，再调用一次接着等。
