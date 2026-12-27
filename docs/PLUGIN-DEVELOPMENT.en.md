# Writing a plugin

[中文](PLUGIN-DEVELOPMENT.md)

From copying a template to a listing in the plugin market, in order. Every field, interface and limit is in the [plugin reference](PLUGINS.md) (Chinese); this guide links to it where you need it.

A plugin lives in your own repository. It needs no change to Antumi's source and no PR to the Antumi repository, and you may release it under any license, closed source included. The market is optional: without it, people can still install your plugin from its GitHub address.

[1. Pick a template](#1-pick-a-template) · [2. Get it running](#2-get-it-running) · [3. Make it yours](#3-make-it-yours) · [4. Change and try](#4-change-and-try) · [5. Check before you submit](#5-check-before-you-submit) · [6. Publish a release](#6-publish-a-release) · [7. Submit to the market](#7-submit-to-the-market) · [8. Release updates](#8-release-updates) · [Common blocks](#common-blocks)

## 1. Pick a template

| You want to | Start from | Reference (Chinese) |
|---|---|---|
| Bring a platform's tasks, bugs or issues into the inbox | [`source-plugin`](../templates/source-plugin/README.md) | [Task sources](PLUGINS.md#开发一个任务来源插件) |
| Add a page you draw yourself to the sidebar | [`page-plugin`](../templates/page-plugin/README.md) | [Pages](PLUGINS.md#插件页面) |
| Do something when a task changes, on a schedule, or from a menu | [`event-plugin`](../templates/event-plugin/README.md) | [Backend](PLUGINS.md#插件后台设置宿主事件定时和命令) |
| Add a panel, overview card or badge that Antumi draws | [`view-plugin`](../templates/view-plugin/README.md) | [Views](PLUGINS.md#插件界面视图徽标和聊天卡片) |
| Show a file format the files panel cannot open | [`page-plugin`](../templates/page-plugin/README.md) without its backend, plus the declaration | [File viewers](PLUGINS.md#文件查看器) |
| Ship skills, slash commands, MCP servers, pets or themes, with no code | [`pack-plugin`](../templates/pack-plugin/README.md) | [Data](PLUGINS.md#数据贡献), [themes](PLUGINS.md#主题和配色) |
| Show plan quotas, or support daily check-ins | [`checkin-plugin`](../templates/checkin-plugin/README.md) | [Quotas](PLUGINS.md#套餐额度), [check-ins](PLUGINS.md#每日签到) |
| Give agents tools, or stop them before they act | [`event-plugin`](../templates/event-plugin/README.md), plus the declaration | [Tools](PLUGINS.md#给智能体的工具), [before an agent acts](PLUGINS.md#在智能体动手前拦下) |
| Add `@` mentions to the composer | [`event-plugin`](../templates/event-plugin/README.md), plus the declaration | [Composer](PLUGINS.md#输入框-引用和补充上下文) |

One plugin can do several of these. Check [what is not possible yet](PLUGINS.md#目前没有的) first: phones do not show plugins, for example, and a plugin can never approve something for the user.

The templates' own READMEs are in Chinese; their code and comments are in English.

## 2. Get it running

You need Node 24, npm and an installed Antumi. This uses the page template, in a macOS or Linux terminal; on Windows, copy the same folder and run the npm commands.

```sh
git clone --depth 1 https://github.com/flyhero/antumi.git
cp -R antumi/templates/page-plugin my-plugin
cd my-plugin
npm install
npm run check
```

`npm run check` type-checks, tests and packages, giving you:

- `dist/plugin/`: the folder to load while developing.
- `dist/<package name>-<version>.zip`: the file to publish.

Then load it in Antumi:

1. Open **Settings → Plugins** and turn on **Developer mode**.
2. Click **Load a plugin in development** and choose `dist/plugin/`, not `dist/`. For `pack-plugin` you can also choose the source folder.
3. Read the access list and confirm. The plugin appears in the list, marked as in development; the page template also adds **Task list** to the sidebar.

To keep your real data out of it, run a separate instance from source, as in [Contributing](../CONTRIBUTING.md#running-from-source).

## 3. Make it yours

Start with `manifest.json` (all fields: [Manifest](PLUGINS.md#manifest)):

| Field | What to write |
|---|---|
| `id` | Your own namespace, such as `acme.task-list`. **Never change it once published**: users' settings and data belong to it. `antumi.` is for official plugins only |
| `version` | The same as `version` in `package.json` |
| `name`, `description` | Required for the market. The templates write them in Chinese, with English in `translations.en`; always give the English |
| `engines.antumi` | The range you have really tried. If you use a newer ability, start from the version that has it |
| `platforms` | Only when it does not run everywhere: some of `windows`, `macos` and `linux`, such as `["windows"]`, see [supported systems](PLUGINS.md#只支持部分系统) |
| `access` | The truth about which Antumi data, sites, files and programs it uses, see [access list](PLUGINS.md#访问清单). List only what you need: users see every item when they install |

Then change the package name in `package.json`, which names the ZIP. The templates' `LICENSE` is MIT: fill in the year and your name, or use another license and change `license` in `package.json` to match.

Four things to remember in the code:

- Every backend call is a new process, so nothing in memory lasts. Keep things in `host.storage`.
- The backend's stdout belongs to the SDK; log with `console.error`. Never put a token in a log or an error message.
- Pass the `signal` you are given to every network request, so a cancel or timeout stops it.
- Keep secrets out of your code and repository. Take them in a [secret setting](PLUGINS.md#插件设置) or, for a task source, at sign-in.

## 4. Change and try

Run `npm run build` after a change. Antumi sees `dist/plugin/` change and reloads the plugin; there is no version to bump and nothing to reinstall.

- **A page's own files changed**: also reload the window to see them, with **View → Reload** (⌘R on macOS, Ctrl+R on Windows and Linux).
- **It did not reload** (network shares, container mounts): click **Reload** beside the plugin.
- **Logs and errors**: **Run record** in the plugin's **⋯** menu lists its recent runs, with time taken, result, errors and what it wrote to stderr.
- **Debugging a page**: open the developer tools from the **View** menu and switch the console's context to the plugin's iframe.
- **It failed to load**: it stays in the list with the reason, and tries again after your next change.

More rules are in [developer mode](PLUGINS.md#开发模式).

## 5. Check before you submit

**Write tests.** The SDK comes with a stand-in for Antumi (`@antumi/plugin-sdk/testing`) that runs your backend without the app and applies the real rules to its access list and results. Every template with code has examples; see [testing a backend](PLUGINS.md#测试后台). Cover at least one success and one refusal or failure.

**Scan it yourself.** This is the script the market runs, so you find problems before submitting:

```sh
git clone --depth 1 https://github.com/flyhero/antumi-plugins.git
cd antumi-plugins
npm ci
node market/scan.mjs ../my-plugin/dist/<package name>-<version>.zip --markdown report.md
```

There are three results:

- `clean`: nothing found.
- `review`: you can submit, and a maintainer will read the findings. A plugin with a page always has one `package/markup-script`; that is normal.
- `blocked`: it cannot be listed until you fix it. `report.md` says why; see [common blocks](#common-blocks).

**Install it the way users will.** Remove the development version in **Settings → Plugins**, install the ZIP through **Install from another source**, and go through its main features. If it talks to an outside platform, try it with a real account.

Before publishing:

- [ ] `npm run check` passes and the scan is not `blocked`
- [ ] It works when installed from the ZIP, and after being turned off and on
- [ ] `access` has nothing extra, and each `why` makes the purpose clear
- [ ] You have looked at it in Chinese and English, and its pages in light and dark
- [ ] The README says what it does, how to set it up and what access it needs
- [ ] No tokens, `.env` files or personal details in the repository or the ZIP

## 6. Publish a release

Push the code to a public GitHub repository, with `package-lock.json` and without `dist/` or `node_modules/`. Then publish a full release (not a draft or prerelease) with the ZIP attached:

```sh
gh release create v0.1.0 dist/<package name>-0.1.0.zip --title v0.1.0 --notes "First version"
```

You can also create the release on GitHub's website and drop the ZIP in. The rules:

- The tag is `0.1.0`, `v0.1.0` or `<prefix>0.1.0`, matching `version` in the manifest.
- The ZIP's name ends in `-<version>.zip`, with `manifest.json` at its root. The templates' builds already do this.
- GitHub's automatic "Source code" archives are not plugin packages.

People can now install it from your repository's address.

## 7. Submit to the market

Open the [submission form](https://github.com/flyhero/antumi-plugins/issues/new?template=submit-plugin.yml) (in the app: **Submit it to the market**, at the bottom of the plugin market). Give the repository and the release tag, plus the file name if the release has several ZIPs. Saying in the notes why you need a permission speeds up the review.

Then:

1. A bot downloads and scans your release and replies on the issue.
2. If it passes, the bot opens a PR for you and links it. If not, the reply says why; fix it and edit the issue to try again.
3. A maintainer reviews and merges it. For a first listing a person checks three things: the scan report, that each item of access is really needed, and that the ID and name are not someone else's.
4. Once merged, users see it after refreshing the plugin market.

If the code changes, publish a new version rather than replacing a published ZIP: the market records its SHA-256, and a different file will not install.

Prefer the form. You can also open the PR yourself (steps in the [market's README](https://github.com/flyhero/antumi-plugins/blob/main/market/README.md), Chinese), but for first-time contributors the checks on it wait for a maintainer's approval to run.

## 8. Release updates

Raise the version in both `package.json` and `manifest.json` and publish another release as in step 6. **There is nothing to submit again**: a daily job finds it and updates the market when there is nothing new to look at.

It opens a PR for a maintainer instead when:

- the plugin asks for more access (permissions, sites, files, programs and so on), or starts to include code;
- the scan has new findings to review.

When it asks for more access, users also confirm before updating. Stay compatible with existing settings and data, and never change a task source's source ID.

## Common blocks

| In the report | Why, and what to do |
|---|---|
| `network/undeclared-host` | The code names a site you did not declare. Add it to `access.network`, each subdomain separately. If users enter the address, add `"networkFromSettings": true` |
| `network/plain-http` | An `http://` address; use `https://` |
| `files/undeclared`, `process/undeclared` | It uses file or child process modules without `access.files` or `access.processes` |
| `env/undeclared` | It reads an environment variable missing from `env` in the manifest |
| `host/scope-missing`, `events/scope-missing` | A host method it calls or an event it subscribes to needs a scope missing from `access.antumi` |
| `code/minified`, `code/obfuscated` | The entry is minified or obfuscated. Build without minifying |
| `dynamic/eval` and the like | Dynamic code, sometimes from a dependency. Replace it |
| `package/contributed-path-missing` | A file or folder the manifest names is not in the ZIP. A skill's folder needs a `SKILL.md` |
| `files/antumi-data` | It touches `~/.antumi` directly. Use host methods, and `dataDir` for its own files |

All rules are in the [market's README](https://github.com/flyhero/antumi-plugins/blob/main/market/README.md#规则) (Chinese).

## Getting help

- An ability you need is missing, or the docs are unclear: open an issue in the [Antumi repository](https://github.com/flyhero/antumi/issues) saying what you want to build.
- The scan is wrong, or nobody answers your submission: open an issue in the [antumi-plugins repository](https://github.com/flyhero/antumi-plugins/issues) with the scan report.
