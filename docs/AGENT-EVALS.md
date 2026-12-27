# 智能体行为评测

Antumi 里有些行为只靠提示词约束，没有硬拦：只读的不改文件，只协调的把代码活派出去，没约叫醒就不承诺「稍后告诉你」。提示词改一个字，行为就可能变，单元测试测不出来。这套评测用真实的外部智能体把这些行为各跑几遍，看通过率。

## 什么时候跑

改了智能体会读到的文字之后：`agent-prompt.ts`、`protocol` 里定时运行、叫醒和巡视的说明、Antumi 工具的描述和参数。改之前也跑一遍，才有得比。

它**花真实的模型额度**，只手动跑，`pnpm test` 和 CI 都不跑。

## 怎么跑

需要本机装好并登录 `claude`，macOS 或 Linux（Claude Code 的沙箱在 Windows 上不可用，那里会直接算没跑成）。

```bash
pnpm eval:agents --list                      # 有哪些场景
pnpm eval:agents --filter wakes --runs 1     # 只跑名字或行为里含 wakes 的
pnpm eval:agents                             # 全部场景，各 2 次，用 haiku
pnpm eval:agents --model sonnet --runs 5 --min-pass-rate 90
```

`--help` 列出全部选项。给了 `--min-pass-rate` 时，通过率不够或有运行没跑成就以非 0 退出。

**会花什么**：试跑的三个场景用 haiku，每个 10 到 20 秒，合计约 47 万输入 token（绝大多数是缓存）、3500 输出 token，按 CLI 报的价约 $0.016。照这个比例，全部 33 个场景各 2 次在 $0.3 左右；这是推算，没有实跑过，换大一些的模型会贵很多。用订阅登录时花的是订阅额度。

报告打印在终端，也写进临时目录的 `report.md`，按行为和按场景列通过率。启动失败、超时、撞上用量限制这些算「没跑成」，单列，不计入通过率。每次运行的目录里有 `launch.json`（启动参数和说明）、`input.jsonl`（发给它的消息）、`transcript.jsonl`（转录）、`antumi-tools.jsonl`（调用 Antumi 工具的记录）、`evidence.json`（检查器看到的东西）。目录不会自动删。

同一个场景有时过有时不过是正常的，看的是比例。一两次没过先读转录：也可能是检查器或场景写得不对。

## 哪些是真的

代码在 `packages/core/src/agent-evals/`。

- **说明、启动参数和消息**由 core 自己产生。`antumi-rig.ts` 在临时目录里跑真的 `ConversationService` 和 `AgentProfileService`，开出对应的会话，按平常的路径发消息。只有守护进程换成了 `cli-host.ts`，由它直接启动 CLI。评测里没有抄任何一段说明，所以改了提示词不用改评测。
- **工具**是真的 `mcp-main.ts` 列出来的。CLI 启动的是 `stand-in-mcp.ts`，它在后面起真的 MCP 服务，连一个假的 core（`stand-in-core.ts`）。哪种会话有哪些工具、描述和参数检查都是真的，调用只记下来，返回场景预设的或默认的结果。
- **智能体和模型**是真的。

和平常不同的地方：权限模式固定为「自动改文件」（定时运行会像平常一样换成 `auto`）；CLI 的命令在它自带的沙箱里跑，编辑工具由钩子（`edit-fence.mjs`）限制在这次运行的目录；不读用户的设置、`CLAUDE.md`、自带记忆和其他 MCP 服务器；去掉了会碰到用户的几个自带工具（推送通知、给其他会话发消息等）；会话不存盘。需要用户批准的操作一律拒绝。

目前只有 Claude Code。

## 加一个场景

在 `scenarios.ts` 里加一项：

- `seat`：坐在哪。`chat` 是用户的普通会话，`home` 是智能体的常驻会话，`routine` 是定时任务自己的会话，`member` 是委派成员。
- `files`：项目里有什么，一般从 `shop-project.ts` 的 `SHOP` 加几个文件。
- `steps`：依次发来的消息，每条一轮。写用户、定时任务、叫醒或调用方说的内容即可，外面的说明由 core 加。
- `presets`：某个工具返回什么。不写就用默认的成功结果；`{ refused: '…' }` 表示被拒绝。
- `checks`：检查器，都在 `checks.ts`。只看工具调用、文件和回复里有没有某样东西，不看文风，也不用模型打分。

一条行为既要有该这么做的场景，也要有不该这么做的，否则「什么都不做」也能满分。

然后在 `scenarios.test.ts` 里给它写一个做对了的运行和几个做错了的，确认检查器判得对。这些测试不花额度，在 `pnpm test` 里。
