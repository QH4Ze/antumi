<div align="center">

<img src="packages/desktop/build/icon-win.png" alt="" width="76" />

# Antumi（安图米）

**让 Claude Code、Codex 分头写代码，在电脑或手机上验收。**

Antumi 是开源的多智能体工作台，支持 [24 种 Agent](#支持的-agent)，沿用你已有的账号。

[![稳定版](https://img.shields.io/github/v/release/flyhero/antumi?label=stable&color=1677ff)](https://github.com/flyhero/antumi/releases/latest)
[![下载量](https://img.shields.io/github/downloads/flyhero/antumi/total?label=downloads&color=1677ff)](https://github.com/flyhero/antumi/releases)
![macOS](https://img.shields.io/badge/macOS-000000?logo=apple&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-0078D4?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTAgMy40IDkuOCAydjkuNUgwek0xMSAxLjggMjQgMHYxMS40SDExek0wIDEyLjVoOS44VjIyTDAgMjAuNnpNMTEgMTIuNWgxM1YyNGwtMTMtMS44eiIvPjwvc3ZnPg==)
![Linux](https://img.shields.io/badge/Linux-FCC624?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PGVsbGlwc2UgY3g9IjEyIiBjeT0iMTMiIHJ4PSI3IiByeT0iMTAiIGZpbGw9IiMxMTEiLz48ZWxsaXBzZSBjeD0iMTIiIGN5PSIxNS41IiByeD0iNC42IiByeT0iNi41IiBmaWxsPSIjZmZmIi8+PGNpcmNsZSBjeD0iOS44IiBjeT0iNy4yIiByPSIxLjUiIGZpbGw9IiNmZmYiLz48Y2lyY2xlIGN4PSIxNC4yIiBjeT0iNy4yIiByPSIxLjUiIGZpbGw9IiNmZmYiLz48Y2lyY2xlIGN4PSIxMCIgY3k9IjcuNCIgcj0iLjciIGZpbGw9IiMxMTEiLz48Y2lyY2xlIGN4PSIxNCIgY3k9IjcuNCIgcj0iLjciIGZpbGw9IiMxMTEiLz48cGF0aCBkPSJNOS44IDkuNmg0LjRMMTIgMTEuNnoiIGZpbGw9IiNGN0E0MUQiLz48ZWxsaXBzZSBjeD0iOCIgY3k9IjIyLjQiIHJ4PSIzIiByeT0iMS40IiBmaWxsPSIjRjdBNDFEIi8+PGVsbGlwc2UgY3g9IjE2IiBjeT0iMjIuNCIgcng9IjMiIHJ5PSIxLjQiIGZpbGw9IiNGN0E0MUQiLz48L3N2Zz4=)
[![iOS](https://img.shields.io/badge/iOS-000000?logo=apple&logoColor=white)](https://testflight.apple.com/join/dgFaHhws)
[![Android](https://img.shields.io/badge/Android-3DDC84?logo=android&logoColor=white)](docs/MOBILE.md)
[![HarmonyOS](https://img.shields.io/badge/HarmonyOS-000000?logo=harmonyos&logoColor=white)](https://github.com/flyhero/antumi/releases?q=tag:harmony-v0&expanded=true)
[![Web](https://img.shields.io/badge/Web-1677ff?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIiPjxjaXJjbGUgY3g9IjEyIiBjeT0iMTIiIHI9IjEwIi8+PGVsbGlwc2UgY3g9IjEyIiBjeT0iMTIiIHJ4PSI0LjUiIHJ5PSIxMCIvPjxwYXRoIGQ9Ik0yIDEyaDIwIi8+PC9zdmc+)](docs/GETTING-STARTED.md#在浏览器里使用)

**[下载](#下载)** · [无缝衔接](#无缝衔接) · [团队](#把一个任务交给团队) · [手机端](#在手机上接着做) · [使用指南](docs/GETTING-STARTED.md) · [English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/desktop-dark-zh.webp" />
  <img src="docs/assets/readme/desktop-zh.webp" width="100%" alt="Antumi 桌面分屏，左侧 Claude Code 修复邮箱校验并跑测试，右侧 Codex 等待批准升级 React 的命令" />
</picture>

<sub>桌面分屏 · Claude Code 正在跑测试，Codex 等你批准升级 React。本文截图均使用示例数据。</sub>

</div>

## 下载

| 平台 | 安装方式 |
| --- | --- |
| [macOS](https://github.com/flyhero/antumi/releases/latest) | Apple 芯片选 `macos-arm64.dmg`，Intel 选 `macos-x64.dmg`。拖到「应用程序」后打开，首次启动见[安装说明](docs/GETTING-STARTED.md#下载安装)。 |
| [Windows](https://github.com/flyhero/antumi/releases/latest) | `windows-x64.exe`，也可在 [WSL](docs/WSL.md) 里运行 Agent。 |
| [Linux](https://github.com/flyhero/antumi/releases/latest) | x64 的 `.deb` 或 `.AppImage`。 |
| 手机 | [Android APK](https://github.com/flyhero/antumi/releases?q=tag:mobile-v0&expanded=true) · [iOS 公测](https://testflight.apple.com/join/dgFaHhws) · [鸿蒙 HAP](https://github.com/flyhero/antumi/releases?q=tag:harmony-v0&expanded=true)（需[自行签名](docs/GETTING-STARTED.md#鸿蒙手机签名安装)） |
| 鸿蒙 PC | [从源码构建](packages/harmony-pc/README.md) |
| 网页 | 在桌面端的「设置 → 网页访问」打开后，[用浏览器使用](docs/GETTING-STARTED.md#在浏览器里使用)这台电脑上的 Antumi。需 0.23.4 或更高版本。 |

## 无缝衔接

已有的东西直接带过来，不用从头开始：

- **Agent 自动检测。** 启动后识别电脑上已装、已登录的 Claude Code、Codex 等，沿用原来的账号，无需注册 Antumi 账号。
- **会话接着聊。** 终端里聊到一半的会话，一键接着聊，也可以在「设置 → 会话」导入全部历史会话。
- **智能体可导入。** 已有的智能体定义（Markdown）可从文件、文件夹或 GitHub 链接导入，见[怎么建](docs/GETTING-STARTED.md#怎么建)。

准备好了，就[交出第一个 Git 任务](docs/GETTING-STARTED.md#三分钟上手交出第一个任务)：Agent 在独立分支里修改，你在检查器里看 diff，满意再接受。

## 把一个任务交给团队

在「智能体」里给常用角色保存工作指令、记忆和权限。比如，建一个只读的代码审查员，在会话里输入 `@代码审查员 检查这次改动漏了哪些测试`，审查结果会回到原会话。

方案还没定，可以先开[群聊](docs/GETTING-STARTED.md#多个智能体协作)，让不同 Agent 讨论，再从结论创建任务。交给团队后，队长拆分工作，前后端并行开发，测试工程师验证结果。你可以随时打开成员会话，补充要求。

![功能开发、故障排查和版本发布三个团队，每张卡片展示队长与成员分工](docs/assets/readme/teams-zh.webp)

## 在手机上接着做

在电脑的「设置 → 手机」开启「允许手机连接」，点「添加手机」。手机上点「添加电脑」扫码，核对两端的六位确认码。选择「允许查看和操作」后，就能在手机上批准命令、打回任务或接受结果。

![Android 上的会话、任务和智能体页面，展示命令确认、任务验收和定时任务](docs/assets/readme/mobile-zh.webp)

Agent 仍在电脑上运行，手机断开也会继续。保持电脑开机且不休眠，出门后可以用 [Tailscale 或自建中转](docs/GETTING-STARTED.md#在手机上使用)连接，也可以用[个人微信](docs/GETTING-STARTED.md#个人微信远程)发消息。

## 让智能体值班

- **新 Bug 到了，先查原因。** 通过插件把 GitHub、Jira、Linear 或禅道接入收件箱。用[事项自动化](docs/SOURCE-AUTO-INVESTIGATION.md)安排分析，按需创建修复任务、写回原事项。
- **每天早上看一份审查报告。** 设置[定时任务](docs/GETTING-STARTED.md#定时任务)，让智能体在工作日检查前一天的提交，列出风险和缺少的测试，再把后续工作移交给另一个智能体或团队。
- **在群里回答项目问题。** 接入[飞书、Lark、钉钉、企业微信或 Slack](docs/CHANNELS.md)，同事在群里 @ 智能体，它默认只读你指定的项目，在原处回答。
- **额度用完，接着跑。** 支持[多账号](docs/GETTING-STARTED.md#多个账号)的 Agent 检测到额度耗尽后，可以自动切到有额度的账号。也可以把当前会话[移交给其他 Agent](docs/GETTING-STARTED.md#无缝移交)。

## 支持的 Agent

<img src="docs/assets/agents/official/claude.svg" alt="Claude Code" title="Claude Code" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/codex.svg" alt="Codex" title="Codex" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/cursor.svg" alt="Cursor" title="Cursor" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/opencode.svg" alt="OpenCode" title="OpenCode" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/pi.svg" alt="Pi" title="Pi" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/dsh.svg" alt="DeepSeek Harness" title="DeepSeek Harness" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/antigravity.svg" alt="Antigravity" title="Antigravity" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/zcode.png" alt="ZCode" title="ZCode" height="38" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/kimi.png" alt="Kimi Code" title="Kimi Code" height="40" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/gemini.png" alt="Gemini CLI" title="Gemini CLI" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/codebuddy.svg" alt="CodeBuddy" title="CodeBuddy" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/codearts.svg" alt="CodeArts" title="CodeArts" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/trae.svg" alt="TRAE CLI" title="TRAE CLI" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/omp.svg" alt="omp" title="omp" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/hermes.svg" alt="Hermes Agent" title="Hermes Agent" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/workbuddy.svg" alt="WorkBuddy" title="WorkBuddy" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/mcode.svg" alt="MiniMax Code" title="MiniMax Code" height="40" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/qoder.svg" alt="Qoder（国际版）" title="Qoder（国际版）" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/qoder.svg" alt="Qoder CN（国内版）" title="Qoder CN（国内版）" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/kiro.svg" alt="Kiro CLI" title="Kiro CLI" height="32" align="middle" />&nbsp;&nbsp;<img src="packages/desktop/src/renderer/src/assets/doubao.png" alt="豆包" title="豆包" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/raccoon.svg" alt="小浣熊" title="小浣熊" height="36" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/openclaw.svg" alt="OpenClaw" title="OpenClaw" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/penguin.svg" alt="PenguinHarness" title="PenguinHarness" height="32" align="middle" />

## 文档与开发

任务、会话和设置默认保存在运行 Agent 的电脑上。模型请求会发给你选用的模型服务商。也可以通过 [SSH](docs/REMOTE.md) 把工作放到远程服务器上。

[更新日志](CHANGELOG.md) · [数据存储](docs/GETTING-STARTED.md#数据在哪安全吗) · [常见问题](docs/GETTING-STARTED.md#常见问题) · [插件开发](docs/PLUGIN-DEVELOPMENT.md) · [接入新 Agent](docs/ADDING-AN-AGENT.md) · [技术架构](docs/ARCHITECTURE.md) · [参与贡献](CONTRIBUTING.md)

<details>
<summary><b>怎么从源码运行？</b></summary>

需要 Node ≥ 22.14 和 pnpm 12。

```bash
git clone https://github.com/flyhero/antumi.git
cd antumi
pnpm install
ANTUMI_HOME=~/.antumi-demo pnpm dev
```

`ANTUMI_HOME` 指到一个测试目录，避免碰到自己的真实数据。打包步骤见[发版与打包](docs/RELEASING.md)。

</details>

## 社区与支持

欢迎[反馈问题或建议](https://github.com/flyhero/antumi/issues)，也可以加入微信交流群。

<table>
  <tr>
    <th>微信交流群</th>
    <th>个人微信 · Mr.Wang</th>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/assets/wechat-group.jpg" alt="Antumi 微信交流群" width="200" />
    </td>
    <td align="center">
      <img src="packages/desktop/src/renderer/src/assets/wechat-contact.jpg" alt="Mr.Wang 个人微信二维码" width="260" />
    </td>
  </tr>
  <tr>
    <td align="center"><sub>扫码加入，聊用法、提反馈。</sub></td>
    <td align="center"><sub>扫码添加好友，请注明来意。</sub></td>
  </tr>
</table>

> 感谢 [LINUX DO](https://linux.do) 和 [V2EX](https://www.v2ex.com) 社区的支持。

## 赞助

感谢每一位为 Antumi 提供开发经费、分担证书费用或提供中转服务的朋友。

<table>
  <tr>
    <th>微信赞赏</th>
    <th>支付宝</th>
  </tr>
  <tr>
    <td align="center">
      <img src="packages/desktop/src/renderer/src/assets/sponsor-wechat.jpg" alt="Antumi 微信赞赏码" width="200" />
    </td>
    <td align="center">
      <img src="packages/desktop/src/renderer/src/assets/sponsor-alipay.jpg" alt="Antumi 支付宝收款码" width="200" />
    </td>
  </tr>
</table>

赞助时留言写上昵称或 GitHub 账号，之后会在赞助墙上致谢。

[赞助 Antumi](https://antumi.top/sponsor/) · [查看赞助墙](https://antumi.top/sponsor/#supporters)

## 贡献者

<a href="https://github.com/flyhero/antumi/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=flyhero/antumi" width="600" alt="Antumi 的贡献者" />
</a>

## Star 趋势

<a href="https://www.star-history.com/?repos=flyhero%2Fantumi&amp;type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=flyhero/antumi&amp;type=date&amp;theme=dark" />
    <img src="https://api.star-history.com/chart?repos=flyhero/antumi&amp;type=date" alt="Antumi 在 GitHub 上的 Star 数量随时间的变化" />
  </picture>
</a>
