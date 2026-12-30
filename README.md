<div align="center">

# Antumi

**Build in parallel. Review in one place.**

Antumi is an open-source workspace that runs Claude Code, Codex and [22 more coding agents](#supported-agents) side by side.<br>
Bring your existing accounts, and review their work from your desk or your phone.

[![Stable release](https://img.shields.io/github/v/release/flyhero/antumi?label=stable&color=1677ff)](https://github.com/flyhero/antumi/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/flyhero/antumi/total?label=downloads&color=1677ff)](https://github.com/flyhero/antumi/releases)
![macOS](https://img.shields.io/badge/macOS-000000?logo=apple&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-0078D4?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTAgMy40IDkuOCAydjkuNUgwek0xMSAxLjggMjQgMHYxMS40SDExek0wIDEyLjVoOS44VjIyTDAgMjAuNnpNMTEgMTIuNWgxM1YyNGwtMTMtMS44eiIvPjwvc3ZnPg==)
![Linux](https://img.shields.io/badge/Linux-FCC624?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PGVsbGlwc2UgY3g9IjEyIiBjeT0iMTMiIHJ4PSI3IiByeT0iMTAiIGZpbGw9IiMxMTEiLz48ZWxsaXBzZSBjeD0iMTIiIGN5PSIxNS41IiByeD0iNC42IiByeT0iNi41IiBmaWxsPSIjZmZmIi8+PGNpcmNsZSBjeD0iOS44IiBjeT0iNy4yIiByPSIxLjUiIGZpbGw9IiNmZmYiLz48Y2lyY2xlIGN4PSIxNC4yIiBjeT0iNy4yIiByPSIxLjUiIGZpbGw9IiNmZmYiLz48Y2lyY2xlIGN4PSIxMCIgY3k9IjcuNCIgcj0iLjciIGZpbGw9IiMxMTEiLz48Y2lyY2xlIGN4PSIxNCIgY3k9IjcuNCIgcj0iLjciIGZpbGw9IiMxMTEiLz48cGF0aCBkPSJNOS44IDkuNmg0LjRMMTIgMTEuNnoiIGZpbGw9IiNGN0E0MUQiLz48ZWxsaXBzZSBjeD0iOCIgY3k9IjIyLjQiIHJ4PSIzIiByeT0iMS40IiBmaWxsPSIjRjdBNDFEIi8+PGVsbGlwc2UgY3g9IjE2IiBjeT0iMjIuNCIgcng9IjMiIHJ5PSIxLjQiIGZpbGw9IiNGN0E0MUQiLz48L3N2Zz4=)
[![iOS](https://img.shields.io/badge/iOS-000000?logo=apple&logoColor=white)](https://testflight.apple.com/join/dgFaHhws)
[![Android](https://img.shields.io/badge/Android-3DDC84?logo=android&logoColor=white)](docs/GETTING-STARTED.en.md#on-your-phone)
[![HarmonyOS](https://img.shields.io/badge/HarmonyOS-000000?logo=harmonyos&logoColor=white)](https://github.com/flyhero/antumi/releases?q=tag:harmony-v0&expanded=true)
[![Web](https://img.shields.io/badge/Web-1677ff?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIiPjxjaXJjbGUgY3g9IjEyIiBjeT0iMTIiIHI9IjEwIi8+PGVsbGlwc2UgY3g9IjEyIiBjeT0iMTIiIHJ4PSI0LjUiIHJ5PSIxMCIvPjxwYXRoIGQ9Ik0yIDEyaDIwIi8+PC9zdmc+)](docs/GETTING-STARTED.en.md#in-a-browser)

**[Download](#download)** · [Teams](#give-a-task-to-a-team) · [Mobile](#pick-up-on-your-phone) · [User guide](docs/GETTING-STARTED.en.md) · [简体中文](README.zh-CN.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/desktop-dark-en.webp" />
  <img src="docs/assets/readme/desktop-en.webp" width="100%" alt="Antumi split view: one conversation delegates review, tests and a wider check to three agents, the other tries its change in the built-in browser, with each account's quota at the bottom left" />
</picture>

<sub>Left: review, tests and a wider check go to three agents. Right: an agent tries its own change in the browser. Bottom: how much of each plan is used. All screenshots use sample data.</sub>

</div>

## Download

| Platform | Install |
| --- | --- |
| [macOS](https://github.com/flyhero/antumi/releases/latest) | Choose `macos-arm64.dmg` for Apple silicon or `macos-x64.dmg` for Intel. Drag Antumi to Applications and follow the [first launch instructions](docs/GETTING-STARTED.en.md#download-and-install). |
| [Windows](https://github.com/flyhero/antumi/releases/latest) | `windows-x64.exe`. Agents can also run in [WSL](docs/GETTING-STARTED.en.md#projects-and-agents-live-in-wsl-windows). |
| [Linux](https://github.com/flyhero/antumi/releases/latest) | x64 `.deb` or `.AppImage`. |
| Phone | [Android APK](https://github.com/flyhero/antumi/releases?q=tag:mobile-v0&expanded=true) · [iOS beta](https://testflight.apple.com/join/dgFaHhws) · [HarmonyOS HAP](https://github.com/flyhero/antumi/releases?q=tag:harmony-v0&expanded=true) ([sign it first](docs/GETTING-STARTED.en.md#harmonyos-phones-sign-and-install)) |
| HarmonyOS PC | [Build from source](packages/harmony-pc/README.md) (Chinese) |
| Web | Turn on **Settings → Web access** in the desktop app, then [use Antumi in a browser](docs/GETTING-STARTED.en.md#in-a-browser). Needs 0.23.4 or later. |

## Pick up where you left off

Bring what you already have. Nothing starts from scratch:

- **Agents are detected.** On launch, Antumi finds the Claude Code, Codex and other CLIs already installed and signed in on your computer, and uses your existing accounts. No Antumi account is required.
- **Conversations continue.** Pick up a half-finished terminal conversation in one click, or import your whole history with **Import sessions** under **Settings → Chats**.
- **Agents can be imported.** Existing agent definitions (Markdown) import from files, folders or GitHub links. See [how to create one](docs/GETTING-STARTED.en.md#how-to-create-one).

When you're ready, [hand over your first Git task](docs/GETTING-STARTED.en.md#your-first-task-in-three-minutes). The agent works on its own branch, you read the diff in the inspector, and accept when satisfied.

## Give a task to a team

Save instructions, memory and permissions for each role under **Agents**. Create a read-only reviewer and try `@Reviewer Which tests are missing from this change?` The reviewer works in a separate conversation and reports back in the original thread.

Still weighing options? Let agents compare approaches in a [group chat](docs/GETTING-STARTED.en.md#several-agents-together), then turn the conclusion into a task. Assign it to a team and the lead splits up the work. Frontend and backend developers build in parallel, and a tester checks the result. You can give any member further instructions in their chat.

![Three teams for feature development, bug triage and releases, each with a lead and specialist roles](docs/assets/readme/teams-en.webp)

## Pick up on your phone

On your computer, open **Settings → Phone**, enable **Allow phones to connect** and click **Add a phone**. Tap **Add a computer** on your phone, scan the QR code and compare the six-digit codes. Choose **View and operate** to approve commands, send tasks back for changes or accept the results.

![Android screens showing command approvals, tasks awaiting review, saved agents and routines](docs/assets/readme/mobile-en.webp)

Agents keep running on the computer when your phone disconnects. Keep the computer awake. Away from home, you can connect via [Tailscale or a self-hosted bridge](docs/GETTING-STARTED.en.md#on-your-phone), or send messages through [WeChat](docs/GETTING-STARTED.en.md#personal-wechat-remote).

## Keep work moving between check-ins

- **Triage incoming bugs.** Connect GitHub, Jira, Linear or ZenTao through plugins. Set up [issue automation](docs/GETTING-STARTED.en.md#task-sources) to investigate new reports, create fix tasks or post findings back to the issue.
- **Start each morning with a code review.** [Schedule a weekday routine](docs/GETTING-STARTED.en.md#routines) to check yesterday’s commits for risks and missing tests. Hand the follow-up to another agent or team.
- **Answer project questions in chat.** Connect [Slack, Feishu, Lark, DingTalk or WeCom](docs/GETTING-STARTED.en.md#let-colleagues-ask-on-slack-feishu-or-dingtalk). The agent replies in the channel when someone mentions it. By default it can only read the projects you choose.
- **Keep going when quota runs out.** For agents with [multiple accounts](docs/GETTING-STARTED.en.md#multiple-accounts), Antumi can switch to an available account when it detects a quota limit. You can also [hand the conversation to another agent](docs/GETTING-STARTED.en.md#handoff).

## Supported agents

<img src="docs/assets/agents/official/claude.svg" alt="Claude Code" title="Claude Code" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/codex.svg" alt="Codex" title="Codex" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/cursor.svg" alt="Cursor" title="Cursor" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/opencode.svg" alt="OpenCode" title="OpenCode" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/pi.svg" alt="Pi" title="Pi" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/dsh.svg" alt="DeepSeek Harness" title="DeepSeek Harness" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/antigravity.svg" alt="Antigravity" title="Antigravity" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/zcode.png" alt="ZCode" title="ZCode" height="38" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/kimi.png" alt="Kimi Code" title="Kimi Code" height="40" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/gemini.png" alt="Gemini CLI" title="Gemini CLI" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/codebuddy.svg" alt="CodeBuddy" title="CodeBuddy" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/codearts.svg" alt="CodeArts" title="CodeArts" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/trae.svg" alt="TRAE CLI" title="TRAE CLI" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/omp.svg" alt="omp" title="omp" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/hermes.svg" alt="Hermes Agent" title="Hermes Agent" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/workbuddy.svg" alt="WorkBuddy" title="WorkBuddy" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/mcode.svg" alt="MiniMax Code" title="MiniMax Code" height="40" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/qoder.svg" alt="Qoder (Global)" title="Qoder (Global)" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/qoder.svg" alt="Qoder CN" title="Qoder CN" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/kiro.svg" alt="Kiro CLI" title="Kiro CLI" height="32" align="middle" />&nbsp;&nbsp;<img src="packages/desktop/src/renderer/src/assets/doubao.png" alt="Doubao" title="Doubao" height="32" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/raccoon.svg" alt="SenseTime Raccoon" title="SenseTime Raccoon" height="36" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/openclaw.svg" alt="OpenClaw" title="OpenClaw" height="34" align="middle" />&nbsp;&nbsp;<img src="docs/assets/agents/official/penguin.svg" alt="PenguinHarness" title="PenguinHarness" height="32" align="middle" />

## Documentation and development

Tasks, conversations and settings live on the machine running your agents by default. Model requests go to the provider you choose. You can also run agents on a remote machine over [SSH](docs/REMOTE.md) (Chinese).

[Changelog](CHANGELOG.en.md) · [Data storage](docs/GETTING-STARTED.en.md#where-your-data-is) · [FAQ](docs/GETTING-STARTED.en.md#faq) · [Add an agent](docs/ADDING-AN-AGENT.en.md) · [Contributing](CONTRIBUTING.md) · [Write a plugin](docs/PLUGIN-DEVELOPMENT.en.md) · [Architecture](docs/ARCHITECTURE.md) (Chinese)

<details>
<summary><b>How do I run it from source?</b></summary>

You need Node ≥ 22.14 and pnpm 12.

```bash
git clone https://github.com/flyhero/antumi.git
cd antumi
pnpm install
ANTUMI_HOME=~/.antumi-demo pnpm dev
```

`ANTUMI_HOME` points at a test directory so your real data stays untouched. Packaging steps are in [Releasing](docs/RELEASING.md).

</details>

## Community and support

Join the [Discord server](https://discord.gg/jch2nrv48n) to ask questions and share your setup, or [open an issue](https://github.com/flyhero/antumi/issues) to report a bug or request a feature. There is also a WeChat group on the [community page](https://antumi.top/en/contributors/).

> Thanks to the [LINUX DO](https://linux.do) and [V2EX](https://www.v2ex.com) communities for their support.

## Sponsor

Thank you to everyone who funds development, covers certificate costs or provides relay servers.

The WeChat and Alipay codes are on the website's [sponsor page](https://antumi.top/en/sponsor/). Leave your nickname or GitHub username in the payment note and you will be thanked on the [sponsor wall](https://antumi.top/en/sponsor/#supporters).

## Contributors

<a href="https://github.com/flyhero/antumi/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=flyhero/antumi&amp;columns=17" width="100%" alt="Antumi contributors" />
</a>

## Star history

<a href="https://www.star-history.com/?repos=flyhero%2Fantumi&amp;type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=flyhero/antumi&amp;type=date&amp;theme=dark" />
    <img src="https://api.star-history.com/chart?repos=flyhero/antumi&amp;type=date" alt="GitHub stars for Antumi over time" />
  </picture>
</a>
