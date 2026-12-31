# 接入自己的智能体

Antumi 没有内置的智能体，用户可以自己接进来，不改 Antumi 的代码。内置一种新的智能体见 [ADDING-AN-AGENT.md](ADDING-AN-AGENT.md)。

- **智能体会说 ACP**（Agent Client Protocol，stdio 上的 JSON-RPC）：在「设置 → 外部智能体」点「添加接入…」，填名称、标识和启动命令。
- **智能体说自己的协议**：写一个桥程序把它翻译成 ACP，和 `manifest.json` 放在一个文件夹里，用「从文件夹导入…」加进来。可以从 [templates/connector](../templates/connector) 改起。

接入的程序以用户自己的权限运行，和安装任何命令行工具一样，只接信得过的。

## 文件夹

每个接入是 `~/.antumi/adapters/` 下的一个文件夹。「添加接入…」替用户写好它，「移除」删掉它；自己放进去的，点「重新检测」后出现。没能加载的文件夹会在设置页列出原因。

```
~/.antumi/adapters/my-agent/
├─ manifest.json
├─ icon.png        可选
└─ bridge.mjs      可选
```

## manifest.json

以 `packages/protocol/src/adapter-manifest.ts` 为准。不认识的字段会被忽略。

| 字段 | 必填 | 说明 |
|---|---|---|
| `protocol` | 是 | 固定为 `antumi-adapter/1`，其他版本拒绝加载 |
| `id` | 是 | 小写字母、数字和短横线，2–40 个字符，不能重复。会话记的是它，改了以后旧会话不能继续 |
| `label` | 是 | 界面上的名字 |
| `command` | 是 | `{ argv, env?, unsetEnv? }`。直接启动，不经过 shell |
| `modeValues` | 否 | Antumi 的权限模式对应它 ACP 会话里的哪个模式，如 `{ "ask": "default", "auto": "acceptEdits" }`。可用 `ask`、`acceptEdits`、`plan`、`auto`、`readOnly`；没写的不会提供给用户选 |
| `environment` | 否 | `{ install?, signIn? }`：没找到命令时、需要登录时给用户看的话 |
| `icon` | 否 | 同一文件夹里的 PNG 或 SVG 文件名，不超过 256 KiB |
| `detect` | 否 | `{ commands }`：PATH 上有其中任何一个就算已安装。不写时看启动命令本身；用 `node` 启动桥时应写智能体自己的命令 |
| `translations.en` | 否 | `{ label?, environment? }` 的英文 |

`argv` 里只有这些会被当成路径：

- 第一项（命令）带斜杠时，相对路径按接入的文件夹算。
- 其余各项以 `./` 或 `../` 开头时，按接入的文件夹算。
- 以 `~/` 开头的换成用户的主目录。

其他内容原样传给程序，所以 `npx -y @scope/agent`、`--model openai/gpt` 可以直接写。

`env` 只留在运行 core 的电脑上，不会发给界面和手机。

## 能做什么，不能做什么

所有接入都按同一档最保守的能力对待，manifest 里不能声明更多：Antumi 没法核实第三方程序说自己能做到什么，几个接入又会同时在用，一个的声明不能放宽另一个。

- 默认按智能体自己的设置运行，它通过 `session/request_permission` 请求批准时，Antumi 会问用户。它不问，Antumi 也拦不住。
- 不能用作只读角色、团队规划、定时任务和例程，也没有「全部放行」。要放行，在启动命令里写它自己的参数。
- 不支持模型服务商、多账号、技能和额度。
- 手机 App（Android、鸿蒙）可以使用，要在电脑上添加。会话显示它开始时用的那个接入的名称和 PNG 图标；SVG 图标在手机上显示成通用标志。

## 新会话用哪一个

装了几个时，在「自定义智能体」的运行设置里选「运行后端」。「自动」用文件夹名排在最前、并且找得到命令的那个。选中的那个找不到命令时会提示有问题，不会悄悄换成别的。

已有的会话一直用它开始时的那个；移除以后不能再继续。

## 桥程序

Antumi 把桥当成一个 ACP 智能体：从 stdin 收请求，向 stdout 写应答，每行一条 JSON-RPC。日志写到 stderr。

- 要处理 `initialize`、`session/new`、`session/prompt` 和 `session/cancel`；边做边发 `session/update`，需要用户批准时发 `session/request_permission` 并等它的应答。
- 会话的第一条消息前面带着 Antumi 给智能体的说明，后面才是用户写的话；用户的 MCP 服务和 Antumi 的工具在 `session/new` 的 `mcpServers` 里，用不上可以忽略。
- 支持续聊时，在 `initialize` 里声明 `loadSession`，并处理 `session/load`。
- stdin 关闭时，桥和它启动的进程都要退出。

## 实现

`connector` 是一种内置的智能体，用哪个接入由会话的 `backend` 记录。描述符固定不变（`packages/protocol/src/agents/connector.ts`），加载、添加和启动在 `packages/core/src/agents/connector/`。一个接入都没有时，环境检查不报告这种智能体，界面上除了「添加接入…」按钮不会出现它。
