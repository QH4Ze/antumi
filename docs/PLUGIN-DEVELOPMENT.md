# 插件开发入门

[English](PLUGIN-DEVELOPMENT.en.md)

从复制模板到上架插件市场，按顺序走一遍。字段、接口和限制的完整说明在[插件参考](PLUGINS.md)，这里只在用到时给链接。

插件在你自己的仓库开发和发布，不用改 Antumi 源码，也不用向 Antumi 主仓库提 PR。可以用任何协议发布，包括闭源。上架市场是可选的：不上架，用户也能填你的 GitHub 仓库地址安装。

[1. 选模板](#1-选模板) · [2. 跑起来](#2-跑起来) · [3. 改成你自己的](#3-改成你自己的) · [4. 边改边试](#4-边改边试) · [5. 提交前验证](#5-提交前验证) · [6. 发布 Release](#6-发布-release) · [7. 提交到插件市场](#7-提交到插件市场) · [8. 发布新版本](#8-发布新版本) · [常见的拦截](#常见的拦截)

## 1. 选模板

| 想做什么 | 从哪个模板开始 | 参考 |
|---|---|---|
| 把某个平台的任务、Bug、Issue 接进收件箱 | [`source-plugin`](../templates/source-plugin/README.md) | [任务来源](PLUGINS.md#开发一个任务来源插件) |
| 在侧栏加一个自己画的页面 | [`page-plugin`](../templates/page-plugin/README.md) | [插件页面](PLUGINS.md#插件页面) |
| 任务状态变化、到点或用户点菜单时做一件事 | [`event-plugin`](../templates/event-plugin/README.md) | [插件后台](PLUGINS.md#插件后台设置宿主事件定时和命令) |
| 放面板、概览卡片或徽标，由 Antumi 来画 | [`view-plugin`](../templates/view-plugin/README.md) | [插件界面](PLUGINS.md#插件界面视图徽标和聊天卡片) |
| 让文件面板能看一种它打不开的格式 | [`page-plugin`](../templates/page-plugin/README.md)，去掉后台，换成对应声明 | [文件查看器](PLUGINS.md#文件查看器) |
| 只带技能、斜杠命令、MCP 服务、宠物或主题，不写代码 | [`pack-plugin`](../templates/pack-plugin/README.md) | [数据贡献](PLUGINS.md#数据贡献)、[主题和配色](PLUGINS.md#主题和配色) |
| 显示套餐额度，或支持每日签到 | [`checkin-plugin`](../templates/checkin-plugin/README.md) | [套餐额度](PLUGINS.md#套餐额度)、[每日签到](PLUGINS.md#每日签到) |
| 给智能体提供工具，或在它动手前拦下 | [`event-plugin`](../templates/event-plugin/README.md)，再加上对应声明 | [工具](PLUGINS.md#给智能体的工具)、[动手前拦下](PLUGINS.md#在智能体动手前拦下) |
| 在输入框里加 `@` 引用 | [`event-plugin`](../templates/event-plugin/README.md)，再加上对应声明 | [输入框](PLUGINS.md#输入框-引用和补充上下文) |

一个插件可以同时带几种。动手前看一眼[目前没有的](PLUGINS.md#目前没有的)：比如手机上不显示插件，插件也不能替用户批准操作。

## 2. 跑起来

需要 Node 24、npm，和一个装好的 Antumi。下面以页面模板为例，在 macOS 或 Linux 的终端执行；Windows 上复制同一个目录，再运行 npm 命令。

```sh
git clone --depth 1 https://github.com/flyhero/antumi.git
cp -R antumi/templates/page-plugin my-plugin
cd my-plugin
npm install
npm run check
```

`npm run check` 做类型检查、测试和打包，得到：

- `dist/plugin/`：开发时加载这个目录。
- `dist/<包名>-<版本>.zip`：发布时上传这个文件。

然后在 Antumi 里加载它：

1. 打开「设置 → 插件」，打开「开发者模式」。
2. 点「加载开发中的插件」，选 `dist/plugin/`。不要选 `dist/`。`pack-plugin` 也可以直接选源码目录。
3. 看过访问清单，确认。插件带着「开发中」标记出现在列表里，页面模板还会在侧栏多一个「任务一览」。

不想影响正在用的数据，可以按[贡献指南](../CONTRIBUTING.md#从源码运行)从源码另开一个独立实例来试。

## 3. 改成你自己的

先改 `manifest.json`（全部字段见 [Manifest](PLUGINS.md#manifest)）：

| 字段 | 怎么写 |
|---|---|
| `id` | 用自己的命名空间，如 `acme.task-list`。**发布后不要再改**：用户的设置和数据都跟着它。`antumi.` 开头的只给官方插件用 |
| `version` | 和 `package.json` 的 `version` 相同 |
| `name`、`description` | 上架必填。英文写在 `translations.en` |
| `engines.antumi` | 你实际试过的版本范围。用到较新的能力时，下限写成有这个能力的版本 |
| `platforms` | 只能在部分系统上用时才写，如 `["windows"]`，见[只支持部分系统](PLUGINS.md#只支持部分系统) |
| `access` | 如实写明读写 Antumi 的哪些数据、访问哪些站点、读写哪些文件、运行哪些程序，见[访问清单](PLUGINS.md#访问清单)。只写用得到的，安装时用户会逐项看到 |

再改 `package.json` 的包名，它决定 ZIP 的文件名。模板自带的 `LICENSE` 是 MIT：填上年份和你的名字，或换成你要用的协议，并同步 `package.json` 的 `license`。

写代码时记住四点：

- 后台每次调用都是一个新进程，内存里的东西不会留到下次。要保留的用 `host.storage`。
- 后台的 stdout 只给 SDK 通信用，日志用 `console.error`。不要把 Token 写进日志或错误信息。
- 网络请求都带上收到的 `signal`，用户取消或超时时才能停下。
- 密钥不写进代码和仓库。让用户填在[密钥类型的设置项](PLUGINS.md#插件设置)里，任务来源则在登录时询问。

## 4. 边改边试

改完代码运行 `npm run build`，Antumi 发现 `dist/plugin/` 变了就自动重新加载，不用改版本号，也不用重装。

- **页面的文件改了**，还要重载一次窗口才看得到：菜单「视图 → 重新加载」（macOS 是 ⌘R，Windows 和 Linux 是 Ctrl+R）。
- **没有自动重新加载**（网络共享、容器挂载的目录），点插件旁的「重新加载」。
- **看日志和错误**：插件的「⋯」菜单里有「运行记录」，列出最近每次运行的用时、结果、错误和写到 stderr 的内容。
- **调页面**：菜单「视图」里打开开发者工具，在 Console 里把执行环境切到插件的 iframe。
- **加载失败**：插件会留在列表里并写明原因，改好后自动再试。

开发模式更多的规则见[开发模式](PLUGINS.md#开发模式)。

## 5. 提交前验证

**写测试。** SDK 带一个假的 Antumi（`@antumi/plugin-sdk/testing`），不启动应用就能测后台，还会按真实规则检查访问清单和返回值。每个带代码的模板都有例子，用法见[测试后台](PLUGINS.md#测试后台)。至少测一次正常返回、一次被拒绝或失败。

**自己先扫描一遍。** 市场用的就是这个脚本，先在本地跑，免得提交后才被退回：

```sh
git clone --depth 1 https://github.com/flyhero/antumi-plugins.git
cd antumi-plugins
npm ci
node market/scan.mjs ../my-plugin/dist/<包名>-<版本>.zip --markdown report.md
```

结论有三种：

- `clean`：没有发现。
- `review`：可以提交，由维护者人工看。带页面的插件总会有一条 `package/markup-script`，属于正常情况。
- `blocked`：上不了架，要先改。原因在 `report.md` 里，常见的见[下面](#常见的拦截)。

**按用户的方式装一次。** 在「设置 → 插件」移除开发中的版本，再从「从其他位置安装」安装 ZIP，把主要功能走一遍。对接外部平台的，用真实账号试一次。

发布前对一遍：

- [ ] `npm run check` 通过，扫描没有 `blocked`
- [ ] 从 ZIP 安装后能正常使用，停用、再启用也正常
- [ ] `access` 里没有多余的项，每一项的 `why` 说得清用途
- [ ] 中文和英文界面都看过，页面在深色和浅色下都看得清
- [ ] README 写了它做什么、怎么设置、需要什么权限
- [ ] 仓库和 ZIP 里没有 Token、`.env` 或个人信息

## 6. 发布 Release

把代码推到你的 GitHub 公开仓库，`package-lock.json` 一起提交，`dist/` 和 `node_modules/` 不提交。然后发一个正式 Release（不是草稿，也不是预发布），附上构建出的 ZIP：

```sh
gh release create v0.1.0 dist/<包名>-0.1.0.zip --title v0.1.0 --notes "首个版本"
```

也可以在 GitHub 网页上新建 Release，把 ZIP 拖进去。要求是：

- 标签是 `0.1.0`、`v0.1.0` 或 `<前缀>0.1.0`，和 manifest 的 `version` 一致。
- ZIP 文件名以 `-<版本>.zip` 结尾，根目录直接就是 `manifest.json`。用模板打包的已经符合。
- GitHub 自动生成的「Source code」压缩包不能当安装包。

到这里，别人已经可以用你的仓库地址安装了。

## 7. 提交到插件市场

打开[提交表单](https://github.com/flyhero/antumi-plugins/issues/new?template=submit-plugin.yml)（应用里是插件市场底部的「提交到插件市场」），填仓库和 Release 标签。Release 里有多个 ZIP 时再填文件名。备注里可以写为什么需要某项权限，审核会更快。

接下来：

1. 机器人下载并扫描你的 Release，然后在 Issue 里回复。
2. 通过了，它会替你开一个 PR，回复里有链接。没通过，回复里写着原因，改好后编辑这个 Issue 就会重试。
3. 维护者看过后合并。首次上架都要人工看三件事：扫描报告、每项访问是否确实需要、ID 和名称有没有冒用别人的。
4. 合并后，用户在插件市场点「刷新市场」就能看到。

代码有改动时要发一个新版本，不要替换已发布的 ZIP：市场记着它的 SHA-256，换了就装不上。

建议用表单。自己提 PR 也可以（步骤见[市场说明](https://github.com/flyhero/antumi-plugins/blob/main/market/README.md)），但第一次来的贡献者，PR 上的检查要等维护者批准才会运行。

## 8. 发布新版本

把 `package.json` 和 `manifest.json` 的版本一起加上去，照第 6 步再发一个 Release。**不用再提交市场**：定时任务每天检查一次，没有新问题就自动更新。

下面的情况会改为开 PR，等维护者看过才更新：

- 多要了访问（权限、站点、文件、程序等），或者从不含代码变成含代码。
- 扫描有新的待审发现。

多要访问时，用户更新前也会再确认一次。更新要兼容已有的设置和数据，任务来源插件的来源 ID 也不能变。

## 常见的拦截

| 扫描报告 | 原因和改法 |
|---|---|
| `network/undeclared-host` | 代码里有没声明的站点。写进 `access.network`，子域名要单独写。地址由用户填写的，加 `"networkFromSettings": true` |
| `network/plain-http` | 用了 `http://` 地址，改用 `https://` |
| `files/undeclared`、`process/undeclared` | 用了文件或子进程模块，却没写 `access.files` 或 `access.processes` |
| `env/undeclared` | 读了没写进 manifest `env` 的环境变量 |
| `host/scope-missing`、`events/scope-missing` | 调用的宿主方法或订阅的事件，缺少对应的 `access.antumi` 范围 |
| `code/minified`、`code/obfuscated` | 入口被压缩或混淆了。打包时不要开 minify |
| `dynamic/eval` 等 | 用了动态代码，有时来自依赖。换掉它 |
| `package/contributed-path-missing` | manifest 写到的文件或目录不在 ZIP 里。技能目录里要有 `SKILL.md` |
| `files/antumi-data` | 代码直接读写 `~/.antumi`。改用宿主方法，自己的文件放 `dataDir` |

全部规则见[市场说明](https://github.com/flyhero/antumi-plugins/blob/main/market/README.md#规则)。

## 遇到问题

- 写插件时缺少某个能力，或者文档说不清：到 [Antumi 仓库](https://github.com/flyhero/antumi/issues)开 Issue，说明你想做什么。
- 扫描误报，或提交后没有回复：到 [antumi-plugins 仓库](https://github.com/flyhero/antumi-plugins/issues)开 Issue，附上扫描报告。
