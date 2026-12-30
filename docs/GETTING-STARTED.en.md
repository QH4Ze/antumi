# Antumi user guide

This guide is for people meeting Antumi for the first time, and for the AI that answers questions about how to use it. It is text only, with no screenshots: each screen is described by where it is, what is on it, and what clicking does.

When reading it:

- Words in bold or quotes are names the interface really shows. An arrow such as `Settings → Model providers` is a menu path. On Windows and Linux, ⌘ in a shortcut means Ctrl.
- A link of the form `antumi:settings/...` opens that page of Settings when clicked in the app; elsewhere, read it as a plain path.
- The interface changes often. When the guide does not cover something, or does not match what the user sees, ask for the version under `Settings → Updates`, say which detail you could not confirm, and do not guess.

## Find a chapter by question

| The user wants to / has this problem | Read |
| --- | --- |
| What Antumi is, how it differs from running Claude Code directly | What Antumi is, Core concepts |
| Where something is, what each part of the screen does | Where things are |
| Download and install, the OS blocks the first launch | Install and first launch |
| An agent shows “Sign in to an account” or “Available to install” | Install and first launch → Agent installation and sign-in |
| No official account; want a coding plan, a relay API, CC Switch | Model providers |
| A second account, switching when quota runs out | Multiple accounts |
| Hand over a first task | Your first task in three minutes |
| How a task flows, how to review it, how to open a PR | The task lifecycle |
| Build an agent that works on its own | Agents |
| Delegation, teams, group chats | Several agents together |
| Permission modes, is unattended work safe | Permissions and safety |
| Pull tasks from GitHub, Jira, Linear, ZenTao | Task sources |
| Phone, WeChat, away from the Wi‑Fi | On your phone |
| Use it in a browser, or from another computer | In a browser |
| Let colleagues ask on Slack, Feishu or DingTalk | Let colleagues ask on Slack, Feishu or DingTalk |
| Scheduling, routines, split view, helper, handoff, export | Features |
| Can't find a setting; keep conversations out of the original client; language, close behavior, launch at login, proxy, auto-archive | Settings reference |
| Where data is stored, is anything uploaded | Where your data is |
| Shortcuts | Keyboard shortcuts |
| A specific question or error | FAQ, Troubleshooting checklist |

## What Antumi is

Antumi is a task-first multi-agent manager, with desktop apps for macOS, Windows and Linux and phone apps for Android and HarmonyOS. It ships no model. It manages the command-line agents already installed on your computer (Claude Code, Codex, Cursor, OpenCode and others) and lets them take work, do it and hand it back like colleagues.

In one line: turn your agents into agents that stay on call for you. Give Claude Code or Codex a name, tell it its job, memory and permissions, and it can take bugs, do tasks, patrol on a schedule and answer colleagues' questions in a group chat, collecting what needs your sign-off in one place.

What it solves:

- **A terminal agent answers when asked.** An Antumi agent has a name, a job and a memory, so it knows what to do and how far to go when nobody is watching.
- **Running several agents is no longer a dozen terminal tabs.** Each task gets its own Git worktree and branch, so they never overwrite each other; the board shows every state at a glance; everything waiting on you gathers in the Overview.
- **No extra account to buy.** Antumi uses each agent CLI's own sign-in and subscription, and has no account of its own.
- **Manage from away from the computer.** The phone app, personal WeChat, and mentioning an agent in a Feishu, DingTalk or Slack group all hand work to the agent on your computer.
- **Running out of quota does not stop work.** With another account, it switches and the conversation carries on; without one, it waits for the quota to reset, or you can hand the work to another agent.

How work flows: tasks and bugs (from the Inbox), colleagues' questions in group chats, what you ask in a home conversation or from the phone or WeChat, and routines that fall due all arrive at an agent; the agent, with its own instructions, memory and permissions, hands it to an agent CLI you already installed, using that CLI's own sign-in; progress is written back to the original item, answers appear under the message in the group, and what needs your approval or review collects in the Overview with a notification.

### Supported agents

Twenty-four: Claude Code, Codex, Cursor, OpenCode, Pi, DeepSeek Harness, Antigravity, ZCode, Kimi Code, Gemini CLI, CodeBuddy, CodeArts, TRAE CLI, omp, Hermes Agent, WorkBuddy, MiniMax Code, Qoder (Global), Qoder CN, Kiro CLI, Doubao, SenseTime Raccoon, OpenClaw and PenguinHarness. Use whichever you have installed; Claude Code is not required. Any of them can be the base of an agent, hand work to another, and be delegated to with `@`. The table of permission modes and feature support per agent is under [Common permission modes](#common-permission-modes) below.

### How it differs from opening a Claude Code conversation

It is the same CLI underneath. An agent adds a fixed identity: its instructions, model, skills, MCP servers, permissions and memory are kept together and applied on every start; it has a home conversation you can open any time and can take tasks, run on a schedule and join chat platforms. For a quick one-off question, a plain conversation is enough.

| Situation | Agent CLI alone | With Antumi |
| --- | --- | --- |
| Several things at once | Many terminals, you remember which does what | Board plus Overview, one worktree per task |
| Keeping changes apart | Create branches or worktrees by hand | Created for you, and cleaned up in one click |
| Reviewing | `git diff` yourself | The inspector shows the whole branch diff, runs checks, opens a PR |
| When nobody is watching | Wait | Routines, scheduled sends, automation of incoming items, answering in group chats |
| Out of quota | Switch accounts and start over | Switches accounts and carries on |
| Away from the computer | SSH back in | Handle it from the phone, WeChat or a group chat |

## Core concepts

| Concept | In one line | Where to see it |
| --- | --- | --- |
| Agent (external agent) | The underlying command-line tool, such as Claude Code, Codex or Cursor. Antumi drives it and does not replace it | Settings → External agents |
| Agent profile (also called a bot) | A “position” on top of an agent: a name, instructions, model, skills, memory and permissions | **Agents** in the sidebar |
| Home conversation | An agent's fixed chat entry; changes to its instructions and permissions apply from the next message | Agent card → **Chat** |
| Conversation (shown as “Chats”) | An ordinary chat with an agent, with no branch; good for questions, exploring and discussing a plan | **Chats** in the sidebar |
| Task | A piece of work to deliver: its own worktree and branch, moving on the board Pending → Running → Awaiting review → Completed | **Tasks** in the sidebar |
| Worktree | A Git working tree. One per task; the agent edits in it and never touches your main checkout | The branch tag in the task header |
| Inspector | The panel to the right of a chat, listing what changed from the branch start to now: commits, file diffs, plan, to-dos | The button at the top right of a task |
| Project | A Git repository folder. Tasks and conversations belong to a project | Chosen when you create a task or conversation |
| Inbox | Tasks or bugs synced from GitHub, Jira, Linear or ZenTao; pick one and **Import task** | **Inbox** in the sidebar |
| Overview | The home page: what waits on you, new replies, what is in progress, what is next and to-dos, most of it handled on the spot | **Overview** in the sidebar |
| Delegation | Type `@` in the input box to hand a self-contained piece of work to another agent; the result returns to the main conversation | `@` in the input box |
| Team | A lead (read-only) splits the work, developers implement, reviewers check, in a shared workspace or each in its own worktree | Agents → Teams |
| Group chat | 2 to 5 agents discuss a topic without changing code, and a moderator sums up | The group chat section of the sidebar |
| Routine / schedule | A routine repeats daily, on weekdays, weekly or by Cron. A schedule holds a message or task until quota resets or a set time | **Routines** in the sidebar, the clock button in the input box |
| Permission mode | How far an agent may go: ask each time, accept edits, plan, read-only, allow everything and so on, your choice | The bottom right of the input box |

## Where things are

The feature tour walks you through the overview, conversations (one agent and group chat), tasks, routines, agents and the workbench panels in the status bar, ringing each one and saying what it is and what clicking it does. The first-run guide offers it at the end; to see it at any time, open **Feature tour** in the Help menu at the bottom left.

### Overview: look here first each day

The home page, and where you deal with things. One line under the title says how many items wait on you, how many replies are new and how much is running. On the left, **Waiting on me** lists what wants your approval, answer, reply or review, and what exited abnormally; whatever can be done on the spot is done in the row: allow or deny, answer a question, write a line back, retry. Work whose changes you should look at has **Review**. Below it, **New replies** holds replies you have not looked at, to mark as read or follow up. Questions and approvals from delegated members and team members also collect here.

Click any row to open its conversation in a dialog; press Esc to be back where you were. **Next** at the bottom right goes to the next one waiting on you, and **Open conversation page** to the full page. J / K move between rows and Enter opens one.

The line at the top starts a conversation: pick an agent of your own, write the first message and press Enter. It opens in the dialog, runs on that agent's settings and is in no project. While you have no agents, there is a button to create one instead.

In the desktop app, the button at the top right puts the overview in a window of its own and leaves the main window to your conversations; whatever leads to another page opens in the main window, which comes forward.

On the right are **In progress** and, folded, **Up next** and **To-dos** (absent when the to-do feature is off).

### The sidebar

Entries from top to bottom:

| Entry | Use |
| --- | --- |
| Overview | The home page, collecting what waits on you |
| Inbox | Items synced from external task sources; **Import task** turns one into a board task. Appears once a task source plugin is installed |
| Routines | The page for routines and scheduled sends |
| Statistics | Tokens, cost and work done, by time, model, account and project |
| Plugin entries, such as Reading | Between Routines and Agents; not everyone has them |
| Agents | Three tabs: My agents, Teams, Group chat configs |
| Tasks | The board; the + beside it creates a task |
| Chats | The list of every chat: search, group and sort, new; pinned group chats and agents' home conversations are on top |
| Plugin market | At the bottom of the sidebar. Browse by category or filter by installed plugins. Click the entry again to return. |

### The status bar at the bottom

- Left: Settings (gear), Help (question mark; its menu has **User guide**, **Feature tour**, **Check your setup**, **Ask AI about Antumi**), and “N updates available”.
- Middle: the current account's quota, for example the 5-hour and weekly windows, so you see how long it can still run; accounts can be switched here.
- Right: entries for the Files, Git, Browser, Terminal and Ports panels (Files, Terminal and Browser can each be dragged into their own window); the coffee cup is **Keep computer awake**; “N schedules” opens the list to view, reschedule or cancel.

### The input box in a chat

- Bottom left: “+” to add content; click the agent's name to hand off to another agent (an agent profile's or a group chat member's conversation has no handoff); next to it are the model, provider and reasoning effort.
- Bottom right: permission mode, context usage percentage, the clock (schedule message) and send. When context is nearly full the title below changes colour.
- Type `/` for chat commands and `@` to cite files, projects or earlier conversations, or to delegate to an agent.
- Enter sends and Shift+Enter breaks a line; while the agent is answering, sending queues the message, and ⌘Enter inserts it immediately.

### A task page and the inspector

A task page is a chat plus the inspector on the right. The inspector lists everything that changed from the branch start to now, in tabs: Changes (commits, added and removed lines per file, click to see the diff), Branches, Plan, To-dos and Helper. The Plan tab appears once it has content; a team task or one with delegations also has Team and Delegation tabs. The task header has the branch tag and buttons such as **Create PR** and **Submit for review**.

### The task board

**Tasks** in the sidebar opens the board with four columns: Pending, Running, Awaiting review, Completed; the **Cancelled** toggle at the top shows cancelled tasks. At the top you can search by title, source key or task ID, filter by project and agent (shown only when there is more than one to choose), sort by recent activity, creation time or title, and switch the view between board, list, table and swimlanes. On the board, press N to write a task straight into the first column.

## Install and first launch

### Download and install

Installers are on the [latest release page on GitHub](https://github.com/flyhero/antumi/releases/latest) and bring their own runtime, so Node is not needed.

| System | Download the file ending in | First launch |
| --- | --- | --- |
| macOS · Apple Silicon | `macos-arm64.dmg` | Drag it into Applications, then remove the quarantine attribute (below) |
| macOS · Intel | `macos-x64.dmg` | Same |
| Windows · x64 | `windows-x64.exe` | SmartScreen stops it once: click “More info → Run anyway” |
| Linux · x64 | `linux-amd64.deb` or `linux-x86_64.AppImage` | deb: `sudo apt install ./filename`; AppImage: make it executable and run it |
| Android | `android-arm64-v8a.apk` | From the phone app releases; once installed, pair it with the computer (see “On your phone”) |
| HarmonyOS | `harmony-unsigned.hap` | Unsigned: turn on developer mode and sign it with your own Huawei account (see “On your phone”) |

macOS builds carry only an ad-hoc signature. After installing, run this once in a terminal:

```bash
xattr -dr com.apple.quarantine /Applications/Antumi.app
```

If you would rather not type a command, double-click the app once to be stopped, then click “Open Anyway” under System Settings → Privacy & Security.

- **macOS notifications:** do not run Antumi from inside the dmg, or system notifications cannot be sent. Choose Allow the first time one is sent; if you missed it, open System Settings → Notifications → Antumi, turn on Allow Notifications, and choose Banners or Alerts.
- **Linux:** on Ubuntu 22.04 or later, an AppImage needs `sudo apt install libfuse2` first. On Ubuntu 23.10 or later, if it fails with a sandbox error, use the deb, or add `--no-sandbox`.
- **Android:** if a very old 32-bit phone cannot install `arm64-v8a`, use the `armeabi-v7a` file.

To update, click “N updates available” at the bottom left of the status bar; the app updates itself.

### Agent installation and sign-in

Antumi ships no model; it drives the agent CLIs you already have. The first launch opens a first-run page of at most three screens; the button at the top right skips it at any time. The first screen gets one agent ready: it lists what is on your computer and whether it works, signs you in right on the page, and can install one that is missing; it is skipped when an agent already works. The second brings over your earlier work (projects from Orca and T3 Code, recent sessions from the terminal), and is skipped when there is none. The last has you start with one thing: understand a project, change something small, have another agent review changes, or let a few agents discuss. A click only fills it in; you send it. The same cards are on an empty overview and the new conversation page, each until you have done it. Task sources are connected in **Settings → Task sources**. To check again, open **Help → Check your setup** at the bottom left.

Open [**Settings → External agents**](antumi:settings/agents). Each agent is a row with its name and a status label, and a switch on the right that hides agents you do not want in Antumi. What the labels mean:

| Status label | Meaning | What to do |
| --- | --- | --- |
| Ready · Signed-in account | Installed and signed in | Nothing |
| Ready · Local provider configuration | Installed, and used through a provider or API key the agent configures itself | Nothing |
| Sign in to an account | Installed but not signed in | Run the sign-in command shown on the row in a terminal (such as `opencode auth login`), then click **Scan again** |
| Installed; native provider setup is not yet confirmed | Installed, with sign-in done through a provider or API key | Follow the prompt to sign in on a terminal, or configure one under Settings → Model providers |
| Available to install | Not found on this computer | Click **Install in terminal**, or copy the install command and run it yourself, then click **Scan again** |

An agent can use its own account or a compatible model provider; the setup check shows what yours needs. If an agent is not detected, first confirm its command runs directly in a terminal. After installing it or changing PATH, click **Scan again**: on macOS and Linux this reads your terminal's PATH again, including what nvm adds in `~/.zshrc`, with no restart. On Windows, restart the computer after changing PATH. ZCode's desktop app is detected when installed in the default place; Antigravity is downloaded from this page. The page also lists agent CLIs Antumi knows but has not connected yet.

### Without Git

Without Git you can still chat with agents and let them edit files; a task on a single project edits the folder in place. These need Git (the install command is in [Settings → Updates](antumi:settings/about)), and the project must be a Git repository:

- a new worktree, a team workspace, and a separate workspace for a delegation;
- a task on several projects;
- the Git panel (changes, commits) and creating a PR;
- the skills library: installing and importing skills.

Without Git, Antumi keeps no copy of a file from before it was changed: to be able to go back, install Git or ask the agent to back up first. When two conversations edit the same folder at once, the later write wins.

### Projects and agents live in WSL (Windows)

If you work inside WSL and your agents are installed only in the distro, run Antumi's backend there too: open [**Settings → Runtime location**](antumi:settings/backend-location) (under the Workspace group of the settings sidebar; the WSL choice is there only in the installed app on Windows), and turn on that distro's switch. It connects without a restart, and this machine can stay connected too. Choosing a project there shows the distro's folders, and Antumi uses the git and agents inside it.

- The distro must be WSL 2 and x64, with Node 24 or later as the default version of its login shell. When something is missing, the settings page says in the distro's row what it is and how to fix it.
- Each place has its own tasks, conversations and settings, separate from the other's. Turning a switch off only disconnects: everything there is kept, and running agents go on.
- Not yet available with the backend in WSL: phones connecting directly over the local network, and keeping the computer awake.
- The same Runtime location page (on every system) can also connect to a Linux server or a Mac over SSH (click Connect a new server); Antumi installs Node there if it is missing, and the interface stays on your machine. To have Antumi start again after the server restarts, turn on Start with the server in that server's details (Linux only). See [Remote server](https://github.com/flyhero/antumi/blob/main/docs/REMOTE.md).

## Model providers

You need this chapter only if you have no official account, or want to manage a coding plan or API on its own in Antumi.

**An existing account or provider setup can be used as it is.** When there is only the local configuration, the desktop input box uses it automatically and hides the provider drop-down. Once you add a provider for the current agent, **Provider → Local configuration** in the input box keeps using the agent's existing account or provider, including a relay API that CC Switch set up for Claude Code or Codex. Settings → External agents tells “Ready · Signed-in account” from “Ready · Local provider configuration”; an older backend still shows the general ready state. After switching in CC Switch, newly started agent processes read the new configuration; running ones need a restart.

**Add a provider.** In [**Settings → Model providers**](antumi:settings/model-providers), click **Add provider**. In the form pick a plan (Volcengine Ark, Zhipu GLM, Kimi, MiniMax, Alibaba Cloud Bailian, DeepSeek and others, or Custom), paste the API key, tick the agents that use it, and click **Save and test**. A ✓ on every line of the result means it works. Cursor cannot use a provider. Pick the provider in the **Provider** control of the input box when starting a conversation; it bills the provider's plan, not the agent's quota. The provider cannot be changed once the conversation has started (the model can); to change it, start a new conversation or use handoff to change agents.

**Import from CC Switch.** In **Settings → Model providers**, click **Import from CC Switch**, read the list, tick what you need, and click **Import selected providers**. It handles API providers of Claude Code and Codex, including disabled ones. It reads `.cc-switch/cc-switch.db` under the home directory of the user on the machine running the backend (the old `config.json` also works; enter the real directory if you moved the data). The preview shows no key; after import the key lives in Antumi's credentials file; one with the same name, endpoint and key is skipped, no provider is overwritten, and CC Switch is not changed.

Import is a one-time copy; afterwards you pick providers in Antumi on their own, and later changes in CC Switch are not synced. An entry with no saved model name is looked up through `/models` at import; a failure only affects that entry, and the result page says so; add the model in CC Switch and retry. Import calls no model and runs no connection test, and “Titles, translations and commit messages” stays off by default. Official subscriptions, OAuth-managed entries and ones not yet compatible are marked with a reason and can still be used through Local configuration.

**A local proxy (CLIProxyAPI and the like).** Pick **CLIProxyAPI**; its addresses are filled in for the default port 8317. Use one of the keys under `access.api-keys` in its config, then click **Fetch models from the endpoints**. For another proxy pick **Custom**: Claude Code needs the Anthropic endpoint, Codex the Responses endpoint, and OpenCode takes any. Where the endpoint does not say how large a model is, enter its real limits in the **Context** and **Max output** columns of the model table; tick **Images** for a model that reads them.

**A risk to know.** Using Claude, Gemini or other subscription accounts through a proxy may break their terms and get them banned, more so when left running unattended or with several conversations at once. CLIProxyAPI keeps Antumi's own small requests, such as titles and translations, off it by default (**Titles, translations and commit messages**); if the proxy tells clients apart by their headers, set them under **Extra request headers**.

## Multiple accounts

In [**Settings → Accounts**](antumi:settings/accounts), find the agent you want (the page shows only the agents that can add accounts on this installation, such as Claude Code, Codex, Antigravity and CodeBuddy). At the top of the page is one global switch, **Move to the next account when one runs out**. Below it, each agent has a group listing its accounts with their quota, and a button such as **Add Claude Code account**.

1. Click a button such as **Add Claude Code account**, then **Add and sign in**.
2. Sign in following the prompts in the terminal that appears below the list (Antigravity and some others use **Sign in in the browser**, authorizing your Google account in the browser with progress shown in the terminal; some agents can also **Add with an API key**).
3. When signed in, click **Make active** on the account you want to use.

**Move to the next account when one runs out** is on by default: a conversation that hits a quota limit carries on at once on an account that still has quota, and when every account is used up it waits for the earliest reset. The status bar switches accounts, and each conversation can pick its own. Quota is shown separately for each account; a turn is not automatically retried when the server reports a limit as ordinary reply text.

## Your first task in three minutes

You need at least one ready agent and a Git project folder (a task edits code in that project's worktree).

### Step 1: create an agent (optional; you can use an agent CLI directly)

Click **Agents** in the sidebar, then **New agent**. Enter a name and select the agent and model in the dialog. Write instructions, choose a template, or click **Draft it for me** to describe what you need. There are 9 templates: Code explorer, Code reviewer, Root cause analyst, Test specialist, Technical planner (development), Researcher, Document polisher (writing), Weekly report, PR summary (everyday). You can also **Start from scratch**, **Import Markdown**, or right-click a conversation that went well and choose **Save as agent**. Check file permissions and click **New agent** to open **Configuration → Basics**. Then click the pin button at the bottom of its card, **Pin under Agents**, and it appears at the top of the chat list.

### Step 2: hand over a small task

Click + next to **Tasks** in the sidebar (or press ⌘N). The new-task form asks for:

1. A task title; details can be left empty (Markdown is supported), the title alone is enough;
2. Project: a Git folder;
3. Assignee: the agent you just made, an agent such as Claude Code or Codex, or a team; with an agent you can also pick a provider;
4. Click **Create task** (⌘Enter), then **Start execution** on the board.

**Start execution** first opens a **Start task** dialog where you choose the model and the **Mode**. The mode defaults to Plan and the button then reads **Start planning**; once you confirm, Antumi creates the isolated worktree and branch and starts the agent in plan mode: it reads the code first, asks you what it is unsure of, then proposes a plan. After you read it in the **Plan** tab of the inspector and approve it, it begins to change code.

### Step 3: go do something else

When it finishes or gets stuck waiting for you, a system notification arrives; everything waiting on you is in the Overview. You can also open the task's chat at any time and give more instructions.

### Step 4: review

When the agent thinks it is done, it asks you to **Submit for review** (you can click it too). In the inspector, read the diff of the whole branch, run the project's checks, even have it open the page in the built-in browser. If you are happy, click **Accept**; to change something, say so in the chat; to start over, click **Redo**. You can also click **Create PR** to push the branch to GitHub, GitLab or CNB.

Routines, scheduled sends, automation of incoming items and answering in group chats all run only while the computer is awake; the coffee cup in the status bar keeps it awake.

## The task lifecycle

A task is Antumi's main line. Every task has its own branch and worktree, and one set of state rules. The full path of a task: create (Pending) → start execution (Running: plan first, approve the plan, then change code) → submit for review (Awaiting review) → accept (Completed), or keep going (back to Running), or redo (back to Pending, to start again) → optionally create a PR and merge.

### Starting: plan → approve → execute

- **Start execution** (when all dependencies are done): click **Start execution** to open the **Start task** dialog and choose the model and the **Mode** (default Plan, with the button reading **Start planning**). On confirming, Antumi creates the worktree and branch, the task moves to Running, and the agent starts in plan mode: it reads the code, asks you what it is unsure of, then produces a plan. The plan shows in the inspector's **Plan** tab; when approving, choose **Implement plan, ask before each action** or **Implement plan, accept edits automatically** (some agents also offer an automatic mode and allow-everything), and only then does it change code. To save a confirmation, choose accepting edits automatically.
- **Start planning** (when a dependency is not done): the agent plans read-only and creates no branch. You can **Save plan**, and once the dependencies are done click **Start execution**; it takes the saved plan into a new worktree and checks it before it begins.
- **Run automatically once dependencies are done**: turn on **Auto-run** under the task's dependencies; when all of them reach Completed it starts by itself. Unattended runs use the allow-everything permission.

### Submit for review

An agent exiting does not move a task to Awaiting review (an agent idle for 30 minutes is ended, and the next message continues the same conversation with its context intact). When you think it is done, click **Submit for review**; the inspector opens on the changes.

### Reading the result in the inspector

- **Changes:** commits and the added and removed lines of each file (including what is not committed yet); click one to read its diff, side by side when there is room. You can comment on lines.
- **Branches:** manage the worktree's branch, browse commit history and compare branches.
- **Plan / To-dos:** read the approved plan, and see what the agent noted for you to do. The Plan tab appears once it has content. The PR is in the tag above the message box, see "Creating a PR and auto-accept" below.

### After review, choose one of three

| Choice | Effect |
| --- | --- |
| Accept | The task moves to Completed; only now can tasks that depend on it run |
| Keep going | Send a message in the chat saying what to change: the task returns to Running and the agent continues the earlier conversation (a deleted worktree is rebuilt first) |
| Redo | Start over on this same task: the agent stops, this attempt's changes (including uncommitted ones) are saved on a branch, the task returns to Pending and its plan is cleared, and the chat history stays. You can answer “Why redo?” (optional); on the next start the agent knows the reason and the branch left behind, and uses them as reference without copying them |

A completed task can also be continued or redone. “Keep going” has no button of its own; sending a message in the chat is it.

### Creating a PR and auto-accept

A task that has run has **Create PR** in its header, opening the branch as a pull request on GitHub (an MR if origin is on GitLab, the matching merge request on CNB). A small model drafts the title and description from the commits, the diff and the repository's template; failing checks or review comments can be ticked and handed to the agent to fix. With **Accept tasks once their PR merges** (under **Settings → Chats → General**, off by default), a task moves to Completed automatically once the PR of each of its projects has merged.

The PR (a GitHub pull request, a GitLab MR, or on CNB) shows as a tag above the message box with its current state. Click it for the checks and reviews, and to hand them to the agent, push or merge. Ordinary conversations have them too: one the agent opened, one found on the current branch, or one you add with **Add PR link…** in the conversation's menu.

### Letting Antumi watch a PR

Click the PR tag and turn on **Wake the agent when something happens**, or just tell the agent to watch the PR. When a check fails, somebody comments or a conflict appears, Antumi wakes this conversation's agent to deal with it; waiting uses no quota. When all checks pass, or the PR is merged or closed, you are only notified. Merging is always your click.

- **Pushing:** by default you click **Push**. With **Push its fixes to this branch** on, Antumi pushes what the agent commits, never by force.
- **Pausing:** it pauses and tells you after 3 fixes in a row that still fail, 5 wakes in a row only for comments, or when somebody else pushes to the branch. Say something in the conversation and it goes on.
- **Whose comments count:** only comments from members of the repo wake the agent; anybody else's just show in the panel, for you to hand over or not. In a public repo on CNB the token needs the `repo-manage:r` permission to tell who is a member; without it no comment wakes the agent.
- **Same permissions:** the woken agent keeps the conversation's permission mode, and what needs your approval still waits for you.

### Cleaning up a worktree

A worktree may hold the only copy of an agent's work, so Antumi removes one only when you clean it, or when it is sure nothing is in it: no changes, no commit that no branch contains, and no ignored files that would need rebuilding. Removal is without force and the branch is kept. Worktrees of archived conversations, and of completed tasks and delegations whose changes are merged, are cleaned by that standard after 7 days by default. The worktree cleanup page shows each worktree's state, including those agents made elsewhere on their own (cleaned only by hand), and a cleanup can also delete the branches already merged.

### Running several tasks at once

You can; that is what the board is for. Actual concurrency is bounded by agent quota and by **Maximum concurrent Agents** under **Settings → Run & permissions → Run** (default 20, from 1 to 50; a session waiting on you counts too, and lowering it does not stop running conversations). In addition, delegations, team calls and tasks a single conversation has open at once add up to at most 10.

## Agents

An agent profile is a “position” on top of an agent CLI: its instructions, model, skills, MCP servers, permissions and memory are kept together and applied on every start.

### How to create one

**Agents** in the sidebar → **My agents** → **New agent**. Enter a name and select the agent and model in the dialog. Write instructions, choose a template, or click **Draft it for me** to describe what you need. There are 9 templates: Code explorer, Code reviewer, Root cause analyst, Test specialist, Technical planner (development); Researcher, Document polisher (writing); Weekly report, PR summary (everyday). You can also **Start from scratch**, import Markdown (GitHub, Gitee and GitLab links, several files at once, and whole folders are supported), or right-click a conversation that went well and choose **Save as agent**.

Templates and generated drafts fill the same dialog. Review the instructions and file permissions, then click **New agent** to open **Configuration → Basics**. Choose **Chat** to try it.

### What the editor asks for

Click an agent card to open **Work**. Items waiting for you appear above ongoing and recent work. **Chat** opens the home conversation. Use the arrow beside it to start a new conversation.

Choose **Configuration** on the card to edit the agent. Switching sections keeps your draft until you save or discard your changes.

- Click the agent’s name to rename it. Click its avatar to choose a look and color under **AI Bot** or **People**, or pick one at random. Then save. **Basics** includes the description and instructions. Expand the editor for longer instructions and choose **Apply to draft** to bring them back to the form.
- **Model and permissions** lets you choose the AI tool, model, file access and when to ask for approval.
- **Skills and tools** lists available skills and MCP servers.
- **Collaboration** controls which agents and teams it can call and whether it may delegate while you are away. With **Only dispatches** enabled, it hands off all work.

Under **Chat platforms**, turning on **Use on chat platforms only** hides the agent from personal conversations, delegations and teams.

Saved changes apply to new conversations. Tasks already running do not change.

Agents you no longer use can be archived: after **Archive** in the card's “⋯” menu, it shows only under the **Archived** tab, no longer appears among those in use or in delegations, and cannot be used for new conversations or delegations. To remove one for good, choose **Delete permanently** in the card's “⋯” menu (archived and in-use cards both have it). It is refused, with the reason, while the agent has a running conversation, a delegation or an unfinished task, or while a team, routine, item automation, group chat config or chat platform connection still refers to it. Deleting removes its configuration and memory too; records already in conversations and tasks stay.

### What every agent has

| Ability | What it is |
| --- | --- |
| Home conversation | The fixed way to reach it. Pinned to the **Agents** section at the top of the chat list, click and chat; WeChat remote can connect straight to it too |
| Work | Board tasks, routines and item automation can all be given to it, carried out with its instructions, memory and permissions. Its tasks, delegations and routine runs are listed under **Work** on the agent's page |
| Routines | Run daily, on weekdays, weekly or by Cron expression, each time in a new conversation or all in the home conversation. Turn on **Patrol on a schedule** and by default it takes a read-only look every weekday at 10:00 and notes what awaits review, what is waiting on you and what failed as to-dos |
| Chat platforms | Connect to Feishu, Lark, DingTalk, WeCom or Slack so colleagues can mention it. Read-only answers by default; set a connection to **Open** and what colleagues ask it simply does, leaving steps that need confirmation to you |
| Memory | The chat shows what it “remembered”; under **Memory** you can view, edit and clear it, or let it tidy entries for you to confirm. It does not read or write the CLI's own memory files |
| Permissions | Not a section of its own: set under **Ask me before acting?** in Configuration, from ask each time to allow everything, per agent |

Each agent also has a small character avatar that moves when it works, waits for you or fails, and agents can be grouped to keep them tidy.

## Several agents together

There are three ways to cooperate, each with its own use:

| | Delegation | Team | Group chat |
| --- | --- | --- | --- |
| Good for | Handing out a self-contained piece: a review, tests, a root cause | One job to split up | Talking a plan through before anyone works |
| How to start | Type `@` in the input box and pick a ready agent or a saved agent profile | Assign a task to a team (**Assign to team** when starting a task, or pick a team as the assignee) | New group chat with 2 to 5 agents |
| Changes code? | Read-only analysis, or development in its own worktree, several at once | Developers change code; the lead splits and reviewers check | None of them; discussion only |
| Where the result goes | Back to the main conversation | All in one workspace or each in its own worktree, awaiting your review | The moderator sums up; you can create a task from the conclusions |

### Delegation: hand it off with an @

Type `@` in the input box, pick an agent and say clearly what to do. Once sent it works in a conversation of its own, the main conversation's card reads “Working”, and the result returns to the main conversation by itself. When a member is unsure it asks the main conversation first, and only if that cannot answer does it ask you; permission requests are never answered on your behalf and always reach you. When the main conversation is a “coordinates only” agent, code work is sent as board tasks, and members finish on their own branches and hand them back to it for review.

### Teams: lead, developers, reviewers

Under **Agents → Teams**, search by team name, description or member. The total includes the lead. **New task** preselects the team and waits for you to confirm. Click the team badge to choose a design and color under **Matte badges** or **Simple icons**, or use the shuffle button on its lower right for a random one from the same series. To set up a team, enter its name and description at the top and select members in the chart to configure them. Choose **Create team** to save it. Further edits on the same page save automatically and apply to new tasks.

**Agents → Teams → New team** pre-fills members as lead, developer and reviewer, each with its own agent and model. A team has at least 2 members and no upper limit, one of them the lead; running members are bounded by the agent concurrency limit and the rest queue. The lead is read-only and reads the code, makes the plan, assigns the work and summarizes; developers implement; reviewers check read-only.

Team development can divide the work by folder, or let members change the same files at once in separate workspaces, each committing for the lead to merge. When a member fails or is stopped, the team panel shows the file changes it left behind; when a member needs your answer before it can hand back a result, the team panel and the pending dialog tell you.

### Group chat: discuss first, then act

A new group chat takes 2 to 5 members and a topic. There are four ways to discuss: **Round table** (everyone speaks each round and answers the others the next, and the moderator sums up at the end), **Draft and review** (an author drafts, reviewers review independently and revise, until it passes), **Split research** (the moderator splits the question, each member researches a part, and the moderator compiles a report), and **Free mode** (no rounds and no moderator: without an @, every member answers in random order and may pass; with an @, only that member answers; mention one member if you want a summary). Pinned group chats stay in the sidebar under Agents, with an avatar made of the members' avatars; when the discussion ends you can **Create task from conclusions**.

## Permissions and safety

### Common permission modes

Mode names differ a little between agents. Switch them at the bottom right of the input box. The table also shows which agents support read-only roles, scheduling, multiple accounts and custom providers:

| Agent | Common start modes | Read-only role | Scheduling | Multiple accounts | Custom provider |
| --- | --- | :---: | :---: | :---: | :---: |
| [Claude Code](https://github.com/anthropics/claude-code) | Ask each time · Accept edits · Plan | ✓ | ✓ | ✓ | ✓ |
| [Codex](https://github.com/openai/codex) | Automatic · Ask each time · Plan · Read only | ✓ | ✓ | ✓ | ✓ |
| [Cursor](https://cursor.com/cli) | Agent · Plan · Ask · Auto-review | ✓ | — | — | — |
| [OpenCode](https://opencode.ai) | Build · Automatic · Plan · Read only | ✓ | ✓ | — | ✓ |
| [Pi](https://pi.dev) | Default · Automatic · Plan · Read only | ✓ | ✓ | — | ✓ |
| [DeepSeek Harness](DEEPSEEK.md) | Workspace Write · Read Only · Plan | ✓ | ✓ | — | ✓ |
| [Antigravity](ANTIGRAVITY.md) | Ask each time · Accept edits | ✓ | ✓ | ✓ | ✓ |
| [ZCode](ZCODE.md) | Ask before changes · Edit freely · Plan · Read only | ✓ | ✓ | — | ✓ |
| [Kimi Code](KIMI.md) | Default · Plan · Auto | — | ✓ | — | — |
| [Gemini CLI](GEMINI.md) | Default · Auto Edit · Plan | — | ✓ | — | — |
| [CodeBuddy](CODEBUDDY.md) | Always Ask · Accept Edits · Plan · Auto · Don't Ask · Full Access | — | ✓ | ✓ | — |
| [CodeArts](CODEARTS.md) | Build · Automatic · Plan · Read only | ✓ | ✓ | — | — |
| [TRAE CLI](TRAE.md) | Workspace Edit · Plan · Auto | — | ✓ | ✓ | — |
| [omp](OMP.md) | Default · Automatic · Plan · Read only | ✓ | ✓ | — | — |
| [Hermes Agent](HERMES.md) | Default · Accept Edits · Don't Ask | — | ✓ | — | ✓ |
| [WorkBuddy](WORKBUDDY.md) | Always Ask · Accept Edits · Plan · Auto · Don't Ask · Full Access | — | ✓ | ✓ | ✓ |
| [MiniMax Code](MINIMAX-CODE.md) | Ask · Auto | — | — | — | — |
| [Qoder (Global)](QODER.md) | Default · Accept Edits · Auto | — | ✓ | ✓ | — |
| [Qoder CN](QODER.md) | Default · Accept Edits · Auto | — | ✓ | ✓ | — |
| [Kiro CLI](KIRO.md) | Supervised · Autopilot | ✓ | ✓ | — | — |
| Doubao | Always ask · Ask when risky | — | — | — | — |
| SenseTime Raccoon | Default · Any files | — | — | — | — |
| [OpenClaw](OPENCLAW.md) | Gateway default | — | — | — | — |
| [PenguinHarness](PENGUIN.md) | Default | — | — | — | — |

Available modes depend on the version, backend and model. Check **Settings → External agents** for installation requirements and review the rules below before scheduling unattended work.

### A few rules

- In a conversation you chat in yourself, “allow everything” is never selected by default; you must choose it.
- Unattended runs (routines, scheduled sends, automatic execution once dependencies are done) use allow-everything by default: they ask nothing and can finish in one go, so think through the limits of what you hand them. The exception is an agent you have held to a permission mode that asks: it runs in that mode and waits for you. The built-in browser is the exception: they open only local addresses and the **Always allowed sites** in [Settings → Browser](antumi:settings/browser), and are refused any other.
- Only you can answer what needs your confirmation: requests from delegated members, team members and background sub-agents all gather in the Overview under “Waiting on me”, and nobody clicks approve for you.
- A chat platform connection is locked read-only by default: it reads only files of the projects you chose that `.gitignore` does not ignore, and touches nothing else on this computer; only when you set a connection to **Open** does it act with the agent's own permissions.
- Working style **Coordinates only**: the agent hands out work and does none itself, held to it by its instructions.
- Under [**Settings → Run & permissions → Permissions**](antumi:settings/permissions) you set the permission mode new conversations start in (scheduled runs are fixed to allow-everything and cannot be changed there); whether agents may read your records in Antumi is the “Read Antumi records” switch on the [**Built-in tools**](antumi:settings/antumi-tools) tab.

## Task sources

**Optional,** to import tasks from GitHub, Jira, Linear or ZenTao.

1. Open **Plugin market** at the bottom of the sidebar, choose **Task sync** and install the plugin for your platform. Review its scan status and requested access before confirming.
2. Open **Settings → Task sources**, expand the source, fill in the site and filters, click **Sign in** with your token, and turn on **Sync to inbox**.
3. In **Inbox** in the sidebar, click **Sync now**, then **Import task** on an issue. The inbox can be filtered by type.

| Source | What you need |
|---|---|
| GitHub | Personal access token and a search query (add `label:bug` for bugs only) |
| Jira | Site, sign-in email, API token and JQL |
| Linear | Personal API key |
| ZenTao | RESTful API v1 URL (such as `https://zentao.company.com/zentao/api.php/v1`), token and product ID |

For a platform not in the plugin market, use **Install from another source** with a GitHub repository or a local ZIP. To write your own, see the [Writing a plugin](https://github.com/flyhero/antumi/blob/main/docs/PLUGIN-DEVELOPMENT.en.md).

Going further, “item automation” can hand each new item to an agent you pick to analyze first; whether it gives only a conclusion or creates a task to fix it, and whether it writes the result back to the original item, is yours to decide; see [item automation](https://github.com/flyhero/antumi/blob/main/docs/SOURCE-AUTO-INVESTIGATION.md) (Chinese). A task source's token is kept in a file with mode 600, given only to its own source, and never returned to the interface or handed to an agent.

## In a browser

**Optional, off by default.** Turned on, a browser can use the Antumi on this computer (or server) with the same interface as the desktop app: conversations, tasks, approvals, Git, files, the terminal and settings. The built-in browser, the pet and voice input need the desktop app. Pages are laid out for a computer's width; on a phone, use the app.

1. In the desktop app's [**Settings → Web access**](antumi:settings/web-access), turn on **Allow web access**.
2. Click **Create sign-in link** and open the link in the browser you want to sign in. It lasts 5 minutes and signs in one browser, once.

With the phone app paired to this computer and allowed to operate it, you need no link: open the web address in the browser, scan the code on its sign-in page with **Me → Sign in to a web page** in the app, and tap **Allow**. Allow it only while you are looking at that page yourself.

A signed-in browser has full control, including opening a terminal, so sign in only on browsers you trust. Under **Signed-in browsers** you can **Revoke** each one, which disconnects it at once; one not used for 30 days expires by itself.

From another computer, use one of these (Antumi never opens itself to the local network, so `http://IP` does not work):

- **An SSH tunnel:** on the other computer, run `ssh -N -L 7840:127.0.0.1:7840 user@host`, keep it running, then open the sign-in link.
- **Tailscale:** on the machine running Antumi, run `tailscale serve --bg 7840`, put the `https://….ts.net` address it gives under **External addresses**, then create a link.
- **Your own reverse proxy:** forward an HTTPS domain to `127.0.0.1:7840`, with WebSocket support and the `Host` header kept, and put the domain under **External addresses** too. If the proxy or tunnel runs on another machine of the local network, also turn on **Allow a proxy on the local network** and forward to this machine's local address, such as `192.168.1.3:7840`. That stretch is not encrypted, so use it only on a network you trust.

Do not put it on the public internet, with `tailscale funnel` for example.

## On your phone

**Optional,** with Android, iOS and native HarmonyOS apps. Away from the computer, read conversations, answer requests, send messages and files, and create and start tasks to keep agents going. Agents still run on the computer; a phone disconnecting does not stop them. The Android and HarmonyOS apps are installed from GitHub Releases; the iOS app is in a public TestFlight beta.

1. Download `Antumi-…-android-arm64-v8a.apk` from [GitHub Releases](https://github.com/flyhero/antumi/releases) and install it; nearly every phone takes this one. If a very old 32-bit phone will not install it, get `Antumi-…-android-armeabi-v7a.apk` instead. The first time, allow installing apps from unknown sources; if the phone warns you, check the source and continue.

   On an iPhone, install TestFlight from the App Store first, then open the [beta link](https://testflight.apple.com/join/dgFaHhws) to join and install.

   On a HarmonyOS (HarmonyOS NEXT) phone, download `Antumi-…-harmony-unsigned.hap`. It is unsigned: with developer mode on, sign it with your own Huawei developer account (real-name verification required) and install it. See “HarmonyOS phones: sign and install” below.
2. In [**Settings → Phone**](antumi:settings/mobile), turn on **Allow phones to connect** and click **Add a phone**; a QR code appears on the computer.
3. On the phone, tap **Add a computer** and scan the code on the computer. If you cannot scan it, click **Copy pairing link** on the computer, send the link to your phone, and tap it or paste it into the app.
4. Check that the phone and the computer show the same 6-digit code, then choose on the computer:
   - **View only**: read conversations and tasks;
   - **View and operate**: send messages and images, answer requests, start conversations and widen permissions. This hands the phone control of your conversations.

**Settings → Phone → How phones connect** is a row of tabs: Antumi bridge, Local network, Tailscale, WireGuard and WeChat remote, matching the sections below. The phone and the computer need to be on the same Wi‑Fi, with the computer on and awake (click the coffee cup in the status bar to turn on **Keep awake**). The default port is 7820; let it through the firewall. If you lose the phone, click **Revoke** in the device list under **Settings → Phone**; in the phone app's **Settings** you can also ask for fingerprint or face when it opens. The phone and the computer encrypt end to end.

### HarmonyOS phones: sign and install

A HarmonyOS phone installs only packages that were signed. The HAP in Releases is unsigned, so sign it with your own Huawei account and install it on your own phone; each phone is signed once.

You need:

- A Huawei developer account, registered by phone number at [Huawei Developers](https://developer.huawei.com/consumer/cn/); real-name verification is recommended (the signature lasts longer);
- A computer and a cable that carries data.

1. Download `Antumi-…-harmony-unsigned.hap` from the [HarmonyOS releases](https://github.com/flyhero/antumi/releases?q=tag:harmony-v0&expanded=true).
2. On the phone, open **Settings → About phone** and tap the version number several times to turn on developer mode; then under **Settings → System → Developer options** turn on **USB debugging**. Connect the cable to the computer and tap Allow when the phone asks about debugging.
3. Sign and install, either of two ways:
   - **A third-party debugging helper** ([auto-installer](https://github.com/likuai2010/auto-installer), free): sign in with the Huawei account, connect the phone, pick the downloaded HAP, and it signs and installs it. Easiest, but it is not open source and you sign in to your Huawei account inside it, so judge whether you trust it.
   - **DevEco Studio** (Huawei's official tool, free): DevEco cannot sign a downloaded HAP; this route builds from source and does not use the HAP from step 1. Install DevEco Studio from Huawei Developers, download the Antumi source, and open `packages/harmony` in DevEco (choose Cancel if it offers to upgrade or migrate the project; install the API 26 Toolchains if it says they are missing). Under **File → Project Structure → Project → Signing Configs**, tick **Support HarmonyOS** and **Automatically generate signature** and sign in with the Huawei account: it issues a debug certificate and registers the connected phone. Then click Run (▶) and it builds, signs and installs on the phone.
4. When Antumi appears on the phone's home screen, pair it with steps 2 to 4 above.

What to know afterwards:

- **The signature expires:** about 14 days for an account without real-name verification, longer with it. When it lapses the app will not open; sign and install again with the same account, and the pairing and settings are kept.
- **Updating:** download the new HAP and sign and install it with the same account; one signed with another account must be uninstalled first.
- **No notices:** an app installed this way gets no notices while closed. For push you must register the app in your own AppGallery Connect and build it yourself; see “HarmonyOS native app” in the [phone app docs](https://github.com/flyhero/antumi/blob/main/docs/MOBILE.md) (Chinese).
- Developer mode has to stay on.

### Away from home: Tailscale

Off your Wi‑Fi, the phone reaches the computer through [Tailscale](https://tailscale.com). No Antumi server is involved; Tailscale just puts both devices on one private network.

1. Install Tailscale on the computer and the phone and sign in with the same account.
2. In **Settings → Phone** on the computer, look at the addresses phones try: a name ending in `.ts.net` means Antumi found Tailscale.
3. Pair as usual. A phone paired before does not need to scan again: it picks up the name the next time it connects.
4. Keep Tailscale on on the phone when you are out. The phone tries the local addresses first and soon moves on to Tailscale.

If it cannot connect, check that Tailscale and Antumi are both running on the computer, that MagicDNS is on (the default), and, if you changed Tailscale's access controls, that the phone may reach the computer's port 7820 (or the port you set in **Settings → Phone**). Android runs one VPN at a time: another VPN turns Tailscale off.

### Away from home: an Antumi bridge

The computer stays connected to a bridge, and the phone reaches the computer through it when you are out. Nothing else to install on the phone; it runs over plain TCP and leaves the phone's VPN free. The **Antumi bridge** tab in **Settings → Phone → How phones connect** offers two, of which you use one:

| | Official Antumi bridge | Your own server |
|---|---|---|
| What you need | An invitation | A Linux server with a public IP |
| Speed | Limited per computer, on shared bandwidth | No limit by default; depends on your server |
| Upkeep | Run by the author; may not always be up | You install and upgrade it |
| Cost | Free | The bridge is free; bring your own server |
| Where data passes | The author's bridge, and possibly others it recommends | Only your own machine |

Both are encrypted end to end, and the app does the same with either. A bridge cannot read your conversations; its owner can see the IP addresses of the computer and phone, when they connect and how much traffic they use.

**With the official bridge**

1. Add the author on WeChat, `Wang_hero2014` (mention Antumi), for an invitation. Each one works once, for one computer.
2. Paste the whole `address#invitation` into **Enter the invitation** on the **Official Antumi bridge** card and save. It works once it says “Connected to the bridge”.

**With your own server**

1. Open **Use your own server** and click **Copy install script**.
2. Paste it into a root shell on the server (Debian, Ubuntu, CentOS, Alibaba Cloud Linux and the like). It uses the server's Node.js if it is 14 or later and installs one if there is none; the bridge then starts at boot. Allow TCP 7830 in your cloud provider's firewall or security group.
3. Back there, enter the server's public IP or host name under **Enter the server address** and save. For a bridge someone else runs, enter the whole string with a “#” they gave you here. **Connection status** says “Connected to the bridge” once it works.

To upgrade later, open **Install or upgrade your own bridge** on the same page, copy the script and run it on the server again; the computers it knows are not affected.

With either one, phones paired from now on use the bridge from their QR code; one paired before picks it up the next time it connects at home.

On a 3 Mbps cloud server, a 2 MB picture takes about 5 to 7 seconds through the bridge.

### Away from home: your own server (WireGuard)

With a Linux server that has a public IP (a cloud server will do; 3 Mbps is plenty), [WireGuard](https://www.wireguard.com) can relay between the phone and the computer. The phone and the computer already encrypt end to end, so the server only passes on data it cannot read. Nothing to install on the computer and no admin rights: Antumi runs [wireproxy](https://github.com/windtf/wireproxy) itself, downloading it from GitHub the first time (about 4 MB). The same on macOS, Windows and Linux.

1. In **Settings → Phone → How phones connect**, open the **WireGuard** tab, click **Set up** on the “Your own server (WireGuard)” row, enter the server's public IP or host name (UDP port 51820 by default); if the cloud server has a bandwidth limit, enter it in Mbps (say 3) and replies reach the phone several times faster. Click **Create**.
2. Click **Copy server script** and paste it into a root shell on the server (Debian, Ubuntu, CentOS, Alibaba Cloud Linux and the like). It installs WireGuard and starts it at boot. Then allow that UDP port in your cloud provider's firewall or security group.
3. Back in Settings, step 2 says “Connected to the server” once this computer's side works.
4. On the phone, scan the left code to install WireGuard (without Google Play, choose “Download APK File”). In WireGuard, tap **+** → **Scan from QR code** and scan the code shown by **Show the code**, then turn the tunnel on. Only 10.77.0.x goes through the server, so it can stay on without touching the phone's other traffic.

A phone paired before needs no new Antumi code: it picks up the relay's address the next time it connects.

If it cannot connect, read step 2 in Settings, and run `wg show wg-antumi` on the server to see recent handshakes from the computer and the phone. Android runs one VPN at a time, so it is this or Tailscale. For another tunnel or a port forward, enter the address phones use there under **Other addresses**.

### Notices while the app is closed: ntfy

1. Install the [ntfy](https://ntfy.sh) app on the phone and subscribe to a topic only you know, such as `antumi-` followed by random characters.
2. On the computer, enter `https://ntfy.sh/your-topic` in **Push address** on the **Settings → Notifications → Webhook** page and save. (The **Push address** row under **Settings → Phone → Push** has a button that goes straight there; an older backend takes the address right under **Settings → Phone → Push**.)

When a conversation waits for you, finishes a turn or its agent exits unexpectedly, ntfy shows a one-line notice, never the conversation's title or content. ntfy.sh is a public server, so pick a topic that is hard to guess, or use your own ntfy server.

### Personal WeChat remote

Message an agent from personal WeChat and it goes straight to the agent's home conversation; its replies and the results of its routines come back to WeChat.

1. On the desktop, under **Settings → Phone → How phones connect**, open the **WeChat remote** tab, scan the code with personal WeChat and enter the verification code as prompted.
2. Choose an agent or an ordinary conversation and confirm the authorization. Each core supports one WeChat account, up to 12 authorized agents and conversations in all, and WeChat works with one of them at a time. The computer must stay on.
3. In the private chat with the WeChat bot, send `/status` to begin. Other commands: `/sessions` lists what is authorized, `/use <number>` switches, `/resume` resumes a stopped conversation, `/stop` interrupts the running turn, `/help` shows usage.

When an approval or a single-choice question is needed, WeChat sends commands such as `/approve <code>`, `/deny <code>` and `/answer <code> <option number>`; a code lasts 5 minutes, and anything more involved is handled on the desktop. See “Personal WeChat remote” in the [phone app docs](https://github.com/flyhero/antumi/blob/main/docs/MOBILE.md) (Chinese) for the full details.

## Let colleagues ask on Slack, Feishu or DingTalk

Put an agent on Slack and colleagues can mention it in a channel. It answers from the projects you pick: where a feature lives, what an error means. It changes no code and reaches nothing else on this computer.

1. On the **Agents** page create an agent, pick **On a chat platform** at the top, say in its Instructions what it answers and how long its answers run, and save. Such an agent answers only on chat platforms: it has no skills or MCP servers to set and does not appear in your own conversations or delegations.
2. **Chat platforms** now shows below. Click **Add Slack** and follow the five steps:
   - Open Slack's app page, choose **Paste a manifest**, paste the manifest Antumi gives you, create the app and install it to the workspace.
   - Enter two tokens: the App-Level Token (Basic Information → App-Level Tokens, scope `connections:write`) and the Bot User OAuth Token (OAuth & Permissions).
   - Pick the projects it may read. It reads only files of Git repositories that `.gitignore` does not ignore; files like `.env` and keys are withheld.
   - Enter the member IDs and channel IDs that may ask. Anyone else only gets “no access”.
   - Set how many questions each person, and everyone together, may ask a day.
3. Once the state reads “Connected”, `/invite` the app to the channel and mention it. It marks the message with 👀 and answers in a thread under it; mention it again to go on. Screenshots are read, other files are not.

Worth knowing:

- With no model provider picked for the agent, colleagues' questions spend your current Claude Code account.
- Questions asked while the computer is off or asleep are not received, and the platform does not send them again.
- When someone else asks in the same thread, it does not remember what the first person asked: each has a context of their own.
- Who asked what, which files it read and what it answered are all under **Questions** in the same place.
- It answers read-only by default; set a connection to **Open** and what colleagues ask it simply does, leaving steps that need confirmation to you. For the trust model see [chat platform connections](https://github.com/flyhero/antumi/blob/main/docs/CHANNELS.md) (Chinese).

### On Feishu

The steps are the same; click **Add 飞书**. What differs is making the app and finding IDs:

- In the Feishu developer console, create a custom app and add the Bot feature. Under Permissions & Scopes → Batch import/export scopes, paste the scopes Antumi gives you, then publish a version.
- Enter the App ID and App Secret from Credentials & Basic Info and save. Once the state reads “Connected”, go back to Events & Callbacks in the console, choose to receive events through a persistent connection, add the Message received event, and publish another version. Feishu saves a persistent connection only once one is open, so save in Antumi first.
- Feishu shows member IDs and group IDs nowhere. Add the bot to the group and have the colleague mention it once: anyone not yet allowed gets a reply with their ID (starting `ou_`) and the group's (starting `oc_`) to put on the allow list.
- In a group it answers as a topic; mention it again inside the topic to go on.

On Lark, Feishu's international edition, click **Add Lark**: the steps are the same as Feishu's, with the app made in the Lark developer console (open.larksuite.com).

### On DingTalk

The steps are the same; click **Add 钉钉**. What differs:

- In the DingTalk developer console, create an internal app, add the Robot feature with Stream mode as its message receiving mode, and publish the robot. Under Permissions, apply for the permission to send messages as an internal robot (it is needed to read screenshots and to answer slowly), then publish a version.
- Enter the Client ID and Client Secret from the app's credentials and save; wait for “Connected”.
- Member IDs are the userIds of the address book, shown in a member's details in the admin console. Group IDs (starting `cid`) are shown nowhere: have the colleague mention the robot once and take them from the “no access” reply.
- A DingTalk robot can neither answer in a thread nor add 👀: its answer is a new message in the group that mentions the asker, and each mention is a new question that does not remember the last. In a direct message it remembers what came before.

## Features

### Ask AI about Antumi

In a desktop conversation whose agent supports Antumi skill bundles, type `/help` with an optional question, such as `/help How do I add another account?`. **Help → Ask AI about Antumi** opens a new conversation for your question. Answers use the selected agent account or model provider, count toward its usage, and become part of the conversation. Turn off **Antumi help skill** in [**Settings → Skills**](antumi:settings/skills) to remove it from future agent starts; the change applies the next time an agent starts.

When an agent does not support Antumi skill bundles, or the tool is unavailable for the moment, open **Help → User guide** (this document).

### Pick a skill inside the text

In a TRAE or Codex conversation, leave a space after your words, then type `/` or `$` to pick a skill. For example, type “use /sim to check this” and choose `$simplify` from the menu: what is sent is “use $simplify to check this”.

### Handoff

Out of quota, or want another agent to carry on? Click the agent's name at the bottom left of the input box, pick another from the menu, add a note and click **Hand off**. The new agent gets the chat history and keeps working in the same folder.

### Change a team member's model

In the task's **Team** panel, click **Change model** under the lead or another member. If they are working or waiting for your answer, wait for the assignment to end. You can also click **Stop team**, which interrupts active and queued work for the whole team.

The lead uses the new model for the next message or member result. Other members use it on their next assignment or when you click **Retry**. For a paused team, click **Resume team**. The change applies only to this run. The branch, working folder, roles, permissions and team defaults stay the same.

### Export a task's chat

Only tasks can be exported; an ordinary conversation has no export yet. On the desktop, open the task's details or chat and click **More actions → Export chat as Markdown** at the top right. The file lists, in order, the user messages, agent replies and plan text recorded in each stage of the chat, and marks turns that did not finish. Images are noted by count. When viewing a team member's chat, what is exported is that member's chat.

### Add a project to a conversation

If you started chatting without a project, wait until the current turn ends, then choose **Add project…** above the message input and confirm the folder. The chat keeps its history and the next turn runs in the project folder. Existing files stay in the original folder, whose path appears in the confirmation.

### Cross-conversation references

To build on an earlier discussion, type `@` in the composer, select **Conversations**, and find one by title, project, or agent. Select it and describe what to do. The current agent can read the referenced history as needed and keeps working in its current folder. Click a referenced title in a sent message to open the original conversation.

The Conversations category requires **Read Antumi records** in [Settings → Run & permissions → Built-in tools](antumi:settings/antumi-tools). Enabling provides the reading tools from the agent's next start; disabling blocks reads immediately. Handoff changes the agent working on the current conversation; a conversation reference adds source material.

### Return to a conversation from another app

Right-click a conversation in the sidebar, choose **Copy conversation link**, and paste it into your notes, chat or task app. The link opens a web page, which opens Antumi on that conversation; allow it when the browser asks the first time. If nothing happens, choose **Open Antumi** on the page.

You can also ask the agent to add it, for example “Write the conclusions to notes.md and end with a link to this conversation” or “Summarize what I did today, with a link to each conversation”. To have it done every time, put that in the agent's instructions or the project's `AGENTS.md`.

The link keeps working after the conversation is renamed or archived. It holds only the conversation's id, not its title or content, and opens only on a computer that has the conversation. On Linux this needs the deb package; the AppImage does not support it.

### Scheduling: send when quota resets, or at a set time

Scheduling holds a message to send later:

1. Write your message in the input box.
2. Click the **clock** button at the bottom right of the input box; the **Schedule message** popover opens.
3. Choose **When quota resets** or **At a specific time**.
4. Click **Schedule**.

| You can also schedule | Where |
|---|---|
| A task | The clock button on the task's toolbar |
| Approving a plan | **Schedule approval** on the plan card |
| View, reschedule or cancel | “N schedules” in the status bar, or **Up next** in the Overview |

When it is due, the agent runs unattended in the mode shown in the popover; **Change in settings** picks another. Nothing runs while the computer sleeps; turn on **Keep computer awake** from the coffee cup in the status bar.

Schedules of the same agent run one after another in list order, and a waiting one says which it is queued behind. When less than 60% of the quota is used and it did not just reset in the last half hour, it stops waiting and one starts each minute. If you carry on chatting in the conversation a schedule started in, the later schedules do not wait for you to finish.

After a plan approval is scheduled, the plan card folds away and only that schedule stays above the input box; to deal with it now, click **Handle now** beside it and the plan card comes back. If you handle the plan elsewhere before it is due, the schedule cancels itself and does not make the agent start work on the plan a second time.

### Routines

**Routines** in the sidebar → **New routine**: run daily, on weekdays, weekly or by Cron expression, handed to an agent, or choose **Manual only** and click **Run once now**. Five failed runs in a row pause it automatically, and the count starts again after you resume. It does not run while the computer sleeps, and on waking it makes up only the most recent missed run. A routine can **Hand off after each run**, giving the result to an agent or a team you name.

### Split view: two conversations side by side

| To | Do this |
|---|---|
| Open a split | Right-click another conversation → **Open in right split pane**; or ⌘-click it; or drag it onto the chat |
| Move focus | ⌘1 for the left pane, ⌘2 for the right |
| Resize | Drag the divider between them |
| Put away / bring back | ⌘\ |

Each side has its own input, progress and approvals.

### Helper and translation

Select part of a reply and right-click:

- **Ask helper**: opens on the right with a light model and its own context, to explain or dig in without touching the main conversation.
- **Translate**: translates just the selection. When a reply is in another language, a **Translate** button under it translates the whole reply.

The language to translate into, auto-translate and the model used are set under [**Settings → Chats**](antumi:settings/conversation).

You can open the helper without a selection too: right-click in the chat → **Open helper**, or press ⌘I (Ctrl+I on Windows and Linux; change it in [**Settings → Keyboard shortcuts**](antumi:settings/keyboard-shortcuts)), and press it again to put it away. The **Helper** tab in the inspector opens it as well.

Before your first message to the helper, you can tick **Include main conversation** under its input: the helper reads the main conversation's recent messages before answering. The main conversation is not affected, but this uses more quota. Leave it unticked and the helper sees only what you send it.

### Also worth knowing

| Feature | How |
|---|---|
| To-dos | Agents note what you need to do later; tick them off in the inspector's **To-dos** tab; the Overview gathers every conversation's |
| Chat groups | **Group and sort** on the sidebar's **Chats**: by project, agent or run status |
| Keeps running | Agents run in a background process; closing the window does not stop them |
| Chat commands | Save instructions you use often as commands; pin up to 3 above the input box and send with one click |
| Files, terminal, browser | Edit files, watch dev servers and check pages in the workbench; agents can also open a page and read the console themselves |
| Import sessions | The **Import sessions** entry at the top right of [Settings → Chats](antumi:settings/conversation): bring a half-finished CLI session from the terminal into Antumi and carry on |
| Usage | **Statistics** in the sidebar shows tokens and cost by time, model, account and project; [Settings → Quota](antumi:settings/usage) shows what each account has left |
| Year in review | From December 15 to January 31, open it from **Statistics** in the sidebar. Your year of agent usage becomes a set of cards and a **Story**, which you can copy or save as pictures. Counted on this computer, never uploaded |
| Skills and MCP | [Settings → Skills](antumi:settings/skills) manages the skills library; Settings → MCP connects your own MCP servers |

## Settings reference

Open Settings with the gear at the bottom left or ⌘,. The left column groups pages under Interface, Agents, Workspace, Integrations, Extensions and Other, and the search box at the top jumps to a page from a word such as “isolation”, “proxy”, “login” or “archive”. A few pages appear only when the backend supports them; if one is missing, check the version in [Settings → Updates](antumi:settings/about) first.

### Keep conversations out of the original client: session isolation

By default an agent writes the conversations Antumi starts into its own history folder, so the agent's own desktop client or command line lists them too. To keep them apart, turn on [**Settings → Chats → Session isolation**](antumi:settings/conversation-isolation):

- There is one switch per agent, off by default. When it is on, that agent's **new conversations** appear only in Antumi, and their history is stored under `~/.antumi/agent-homes/<agent>/`.
- Existing conversations are left alone and keep their original history folders; turning the switch off does not move anything back.
- The page lists only the agents that support it, such as Codex, Kimi, DeepSeek Harness, OpenCode, Pi, omp, Gemini, Hermes, MiniMax Code, Kiro, CodeBuddy, WorkBuddy and Qoder; trust what you see there. Claude Code is not one of them for now.
- Gemini and Hermes OAuth sign-ins, and the sign-in stored in OpenCode's database, have to be done once more inside the isolated folder; OpenCode can still use a provider configured in Antumi.

### Interface

| To do this | Go to |
| --- | --- |
| Switch light / dark, change colors, chat and terminal fonts and sizes, chat width, the Markdown theme, or set a custom background | [Settings → Appearance](antumi:settings/appearance) |
| Change the interface language; pause looping animations in the background to save resources | [Settings → General](antumi:settings/general) |
| Launch Antumi at login; choose whether the close button minimizes to the tray, quits, or asks | Settings → General (“Startup” and “Window & tray”; not on every system) |
| See how much disk attachments and images use, clear the unused ones, switch automatic clearing | Settings → General → “Storage” |
| System notifications, the island at the top of the screen (Off / When needed / Always), danmaku | [Settings → Notifications](antumi:settings/notifications) |
| Send alerts such as “needs you”, “turn finished”, “work failed” and “a conversation stops responding” to a DingTalk, Feishu, Lark, WeCom or Slack group | Settings → Notifications → Webhook; up to 5. For each, choose which events to send and whether to say only that something happened or to include the title or an excerpt. For a webhook you added earlier, tick **A conversation stops responding** yourself |
| Desktop pet: switch pet, size, opacity, do-not-disturb, status panel, permission bubbles; import Antumi or Codex format pets | [Settings → Pet](antumi:settings/pet) |
| Show usage in the status bar or not, which agents it covers, and whether the percentage means “Used” or “Remaining” | [Settings → Quota](antumi:settings/usage) |
| Change keyboard shortcuts | [Settings → Keyboard shortcuts](antumi:settings/keyboard-shortcuts) |

### Agents

| To do this | Go to |
| --- | --- |
| Check which agents are installed and signed in, re-detect, hide agents you do not use | [Settings → External agents](antumi:settings/agents) |
| Send agents through a proxy (Clash and similar): follow the system, enter an address, or no proxy; set it per agent and test the connection | Settings → External agents → “Proxy” |
| Claude Code's auto-compaction window and its use of your Chrome; Claude Code's “Prompt suggestions” and Codex's “Show predictions” (a gray guess at your next message) | Settings → External agents, the gear on that agent's row |
| Add accounts, switch automatically when quota runs out | [Settings → Accounts](antumi:settings/accounts) |
| Use a third-party coding plan or relay API, import from CC Switch | [Settings → Model providers](antumi:settings/model-providers) |
| Limit how many agents run at once; keep the computer awake while agents work | [Settings → Run & permissions → Run](antumi:settings/run) |
| The permission mode new conversations start in | [Settings → Run & permissions → Permissions](antumi:settings/permissions) |
| Choose which built-in Antumi tools agents can use: terminal, pull requests, the built-in browser, conversation links, to-dos, reading Antumi records, and managing agents, teams, schedules, skills and more | [Settings → Run & permissions → Built-in tools](antumi:settings/antumi-tools). A tool that is off no longer takes up agent context, from the agent's next start |

### Workspace

| To do this | Go to |
| --- | --- |
| Manage recent projects, rename them and pick the icon style; set the files copied into a new worktree (such as `.env`), the setup command run after creating it, and the check command run before submitting for review | [Settings → Project](antumi:settings/projects), then “Project configuration” on the project's row |
| Write one set of coding rules shared by every agent, global or for one project | Settings → Project → “Coding rules” |
| Have AI title conversations (first turn or every turn); auto-archive long-idle conversations; choose where worktrees live; auto-clean unused worktrees; mark a task done once its PR merges; translation; the model for quick tasks | [Settings → Chats → General](antumi:settings/conversation) |
| Look through archived conversations and delete several for good | Settings → Chats → “Archived” |
| Save frequently used prompts as chat commands | Settings → Chats → “Chat commands” |
| Bring in a half-finished terminal session | “Import sessions” at the top right of the Chats page |
| Bring in projects and sessions from Orca or T3 Code | “Import from other tools” at the top right of the Projects page |
| Dictate with the microphone: local offline model or an OpenAI-compatible API, hold to talk or toggle, which microphone | [Settings → Voice → Voice input](antumi:settings/voice) |
| Have replies read to you: offline voice or a cloud service, which voice and how fast, and whether to read each reply when it finishes | [Settings → Voice → Read aloud](antumi:settings/read-aloud) |
| On Windows, run the backend inside WSL, or on a Linux server or a Mac | [Settings → Runtime location](antumi:settings/backend-location) |

### Integrations and extensions

| To do this | Go to |
| --- | --- |
| Install, update or remove plugins, including task-source plugins | [Settings → Plugins](antumi:settings/plugins) |
| Set up GitHub, Jira, Linear or ZenTao: site, filters and sign-in, synced into the inbox | Settings → Task sources |
| Let agents read a Markdown folder or Obsidian vault and take notes when asked; it can be read-only | [Settings → Knowledge base](antumi:settings/knowledge) |
| Whether the browser shows itself when an agent opens a page; which sites are always allowed | [Settings → Browser](antumi:settings/browser) |
| Pair a phone, reach the computer from outside, personal WeChat, phone push | [Settings → Phone](antumi:settings/mobile) |
| Open Antumi in a browser, revoke a signed-in browser | [Settings → Web access](antumi:settings/web-access) |
| Install, update or turn off skills | [Settings → Skills](antumi:settings/skills) |
| Connect MCP servers and choose which agents may use them | Settings → MCP |
| Move to another computer: export agents, teams, group-chat setups, chat commands, providers and MCP to a file, preview it on the other computer, then import | Settings → Transfer settings |

### Other

| To do this | Go to |
| --- | --- |
| See the version, check for updates, choose automatic updates or prereleases; see Git and backend connection status | [Settings → Updates](antumi:settings/about) |
| Report a problem, join the community group, share or sponsor Antumi | Settings → Support & feedback |
| Chase an odd agent problem: record the raw data between Antumi and agents | Settings → Debug (off by default; the record keeps growing, so turn it off when done) |

## Where your data is

- **All on your computer.** Tasks, conversations and settings are kept in `~/.antumi/`. The backend listens on `127.0.0.1` only, and connecting to it takes a token from this machine; only after you turn on phone access is a separate port opened for paired phones. Antumi itself uploads nothing; your code and conversations go to the model provider behind the agent you chose, exactly as when you use it directly in a terminal.
- **Secrets are kept apart.** A task source's token lives in a file with mode 600, is given only to its own source, and is never returned to the interface or handed to an agent.
- **Phone and computer encrypt end to end.** When relayed through your own server, the server only passes on ciphertext it cannot read.
- **Agents in groups are read-only by default.** They read only files of the projects you chose that `.gitignore` does not ignore.
- **Your CLI's configuration is left alone.** Multiple accounts and providers work by injecting environment variables each time an agent starts, without changing the agent's own configuration; the terminal works as before.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| N (on the board) | Write a task |
| ⌘N | New task in full |
| ⌘K | Search chats, tasks, agents and files |
| ⌘B | Hide or show the sidebar |
| ⌘, | Open Settings |
| ⌘E / ⌘L | Open the Files / Browser panel |
| ⌘J (macOS) or Ctrl+` | Open the Terminal panel |
| ⌘G | Open the Git panel |
| ⌘1 / ⌘2 | Move split-view focus |
| ⌘\ | Put away or bring back the split |
| ⌘I | Open or put away the helper |
| Enter / Shift+Enter | Send / new line |
| ⌘Enter | Insert a message right away while the agent works |
| ⌘Shift+Enter | Send to a new conversation with the same setup |
| Esc | Interrupt the current turn |
| ⌘Shift+M | Voice input |
| ⌘F | Find in a chat or file |
| ⌘S | Save the file being edited |

All shortcuts can be viewed and changed in [Settings → Keyboard shortcuts](antumi:settings/keyboard-shortcuts); on Windows and Linux, read ⌘ as Ctrl.

## FAQ

### Getting started and concepts

**How is an agent different from opening a Claude Code conversation?** It is the same CLI underneath. An agent adds a fixed identity: its instructions, model, skills, MCP servers, permissions and memory are kept together and applied on every start; it has a home conversation you can open any time and can take tasks, run on a schedule and join chat platforms. For a quick one-off question, a plain conversation is enough.

**Do I need to buy an API or register an account?** No. Antumi uses each agent CLI's own sign-in and subscription, and has no account of its own. To use a coding plan or a custom endpoint, add it under Settings → Model providers.

**Which agents are supported? Must I install Claude Code?** No. See “Supported agents”. Use whichever you have installed.

**What is the difference between a conversation and a task, and when do I use which?** A conversation is an ordinary chat you can start any time, with no branch, good for questions, exploring and discussing a plan. A task is a piece of work to deliver, with its own worktree and branch, going through plan → approve → execute → review. If it will change code and you want to read the diff before merging, make a task.

**Must a project be a Git repository?** A task must (it needs a worktree and a branch). A conversation does not need a project; if you started without one, wait until the turn ends and choose **Add project…** above the input box. What works with no Git at all is under “Without Git”.

**Does it change my CLI's configuration? Can I still use the terminal?** You can, as before. Multiple accounts and providers work by injecting environment variables each time an agent starts, without changing the agent's own configuration. A half-finished terminal session can be brought into Antumi through the **Import sessions** entry at the top right of Settings → Chats.

**Does closing the window stop the agents?** No; agents run in a background process. A sleeping computer does, though: routines, scheduled sends, item automation and answering in group chats all need the computer awake; turn on **Keep awake** from the coffee cup in the status bar.

**Are my code and conversations uploaded?** Antumi itself uploads nothing. Tasks, conversations and settings are kept in `~/.antumi/` on your computer, and the backend listens on `127.0.0.1` only; your code and conversations go to the model provider behind the agent you chose.

### Installation and environment

**macOS says the app is “damaged” or will not open.** The app carries only an ad-hoc signature. After installing it in Applications, run `xattr -dr com.apple.quarantine /Applications/Antumi.app` once in a terminal; or double-click it once to be stopped, then click “Open Anyway” in System Settings → Privacy & Security.

**No system notifications?** Do not run Antumi from inside the dmg. Choose Allow the first time one is sent; if you missed it, open System Settings → Notifications → Antumi, turn on Allow Notifications and choose Banners or Alerts.

**An agent shows “Sign in to an account” or is not detected in Settings?** First run the sign-in command it shows in a terminal, then click **Scan again**. If it is not detected, confirm the command runs directly in a terminal. After installing it or changing PATH, click **Scan again**: on macOS and Linux this reads your terminal's PATH again, including what nvm adds in `~/.zshrc`, with no restart. On Windows, restart the computer after changing PATH.

**My projects and agents are all in WSL.** See “Projects and agents live in WSL (Windows)”.

**The AppImage will not open on Linux?** On Ubuntu 22.04 or later, run `sudo apt install libfuse2` first; on Ubuntu 23.10 or later, if it fails with a sandbox error, use the deb, or add `--no-sandbox`.

**An agent can't reach the network; do I need a proxy?** On the “Proxy” tab of [Settings → External agents](antumi:settings/agents), choose “Follow system” or enter an address, and press “Test proxy” to confirm it works; a single agent can also be set to use or skip the proxy. New agent processes pick it up immediately; running conversations need a restart or a new chat.

**I want the close button to quit, or Antumi not to launch at login.** Change “When closing the window” and “Launch Antumi at login” in [Settings → General](antumi:settings/general). The interface language and pausing background animations are on the same page.

**How do I run it from source?** You need Node ≥ 22.14 and pnpm 12: `git clone`, `pnpm install`, then `ANTUMI_HOME=~/.antumi-demo pnpm dev`. Point `ANTUMI_HOME` at a test folder so your real data is not touched.

### Tasks and conversations

**Why does a task not change code right away, and ask me to approve a plan first?** By design: after **Start execution** the agent first reads the code in plan mode, asks questions and produces a plan, and changes code only after you approve it. To save a confirmation, choose **accept edits automatically** when approving. Unattended runs (routines, scheduled sends, automatic execution) use allow-everything by default.

**The agent seems done, but the task is still Running?** An agent exiting does not move the task to Awaiting review; you (or it) must click **Submit for review**. An agent idle for 30 minutes is ended, and the next message continues the same conversation with its context intact.

**What if I am not happy at review?** Choose one of three: keep going (say in the chat what to change, and the task returns to Running), redo (the task returns to Pending, this attempt's changes are saved on a branch, and you can leave a reason), or accept it and change it yourself. A Completed task can also be continued.

**Do worktrees take a lot of disk? Are they deleted automatically?** A worktree may hold the only copy of an agent's work, so one is removed only when you clean it, or when it is sure nothing is in it, and always without force and with its branch kept.

**Can I run several tasks at once? Is there a limit?** Yes. Actual concurrency is bounded by agent quota and by the concurrency limit under Settings → Run & permissions → Run; delegations, team calls and tasks one conversation has open at once add up to at most 10.

**How do I keep Antumi's conversations out of the agent's original client?** Turn on the switch for that agent in [Settings → Chats → Session isolation](antumi:settings/conversation-isolation). Conversations you start afterwards stay in Antumi; existing ones are not moved. Claude Code is not supported yet; see the Settings reference.

**Can a task's or conversation's chat be exported?** A task's can: **More actions → Export chat as Markdown** at the top right of the task details or chat. An ordinary conversation has no export yet; use an `@` reference to bring it into a new chat.

### Agents, routines and chat platforms

**What is an agent's “Memory”? Does it read the CLI's own memory?** Memory is a set of entries in Antumi that belong to this agent: the chat shows what it “remembered”, and the **Memory** page lets you view, edit and clear them, or let it tidy them for you to confirm. It does not read or write the CLI's own memory files.

**A routine did not run, or shows as paused?** Check three things: whether the computer slept (it does not run asleep); whether five failures in a row paused it (the count restarts after you resume); and whether its agent is ready and its permission mode suitable. Try **Run once now** first to see what error it reports.

**How many members can a group chat or team have?** A group chat takes 2 to 5 agents or agent profiles; a team has at least 2 members and no upper limit.

**A colleague mentions the bot in Feishu and nothing happens?** Check one by one: the agent's connection reads “Connected”; the Feishu console subscribes to the Message received event (by persistent connection) and a version is published; the bot is in the group; the asker and the group are on the allow list (someone not yet allowed gets a reply containing their ID); and your computer is awake.

**How do I delete an agent?** Choose **Delete permanently** in the card's “⋯” menu (archived and in-use cards both have it); see the Agents chapter. To only put it away for now, **Archive** it.

### Quota, models and providers

**What if I run out of quota?** With another account it switches automatically and the conversation carries on (Settings → Accounts, on by default); without one, use the clock in the input box to schedule the message for when quota resets, or hand off to another agent. The status bar shows each account's 5-hour and weekly quota.

**Can I use a third-party coding plan or a relay API?** Yes. Under Settings → Model providers, connect Volcengine Ark, Zhipu GLM, Kimi, MiniMax, Alibaba Cloud Bailian, DeepSeek and others, or a custom endpoint; an existing CC Switch setup can be imported as it is. Note that Cursor cannot use a provider, and using an official subscription account through a proxy may break its terms and get it banned.

**Can I change the model or provider in the middle of a conversation?** The model can be changed in the input box; the provider cannot once the conversation has started. To change it, start a new conversation or use handoff to change agents.

**What if the context is nearly full?** Next to the input box is the context usage percentage, and the title below changes colour when it is nearly full. Start a new conversation, or hand the work to another agent; Claude Code's own compaction keeps working as usual.

### Phone and remote

**The phone cannot connect to the computer?** Check in order: Antumi is running on the computer and it has not gone to sleep (the coffee cup in the status bar keeps it awake); **Allow phones to connect** is on under Settings → Phone; the phone and the computer are on the same Wi‑Fi; the firewall lets the port through (7820 by default); Android runs one VPN at a time, so another VPN turns Tailscale off.

**How do I use it when not on the same Wi‑Fi?** One of four: Tailscale, an Antumi bridge on your own server, WireGuard, or the author's shared bridge via WeChat. Everything is encrypted end to end, and a relay only passes on data it cannot read. See the “Away from home” sections.

**Is there an iOS app? Can the phone app create tasks?** Yes. The iOS app is in a public TestFlight beta: install TestFlight from the App Store, then open the [beta link](https://testflight.apple.com/join/dgFaHhws) to join. The phone can read conversations, answer requests, send messages and files, and create and start tasks; on Android it can also handle work delegated from the Agents page. The agents always run on the computer.

**I lost my phone.** Click **Revoke** in the device list under Settings → Phone on the computer; in the phone app's settings you can also ask for fingerprint or face when it opens.

### Other

**Where do I report a problem or ask for a feature?** Open an issue in the GitHub repository `flyhero/antumi` (include the agent to connect, steps to reproduce and a screenshot); you can also join the [Discord server](https://discord.gg/jch2nrv48n) or the WeChat group to talk about usage, give feedback and follow updates; **Settings → Support & feedback** in the app leads there too.

## Troubleshooting checklist

| Symptom | Look at first | What to do |
| --- | --- | --- |
| An agent is not ready | Settings → External agents | Sign in or install following the prompt in a terminal and click **Scan again**; or run **Help → Check your setup** |
| Nothing happens after sending a message | The status bar's account quota; the status at the top right of the conversation | When quota is used up it offers to switch accounts or schedule; when an agent exits abnormally, the Overview shows it as exited abnormally, and **Retry** restarts it |
| A task is stuck on Running | The task's chat | See whether the agent is waiting for plan approval or a permission confirmation; if it is done, click **Submit for review** |
| Many items under “Waiting on me” in the Overview | Overview → Waiting on me | Approve, answer or reply in the row, or open the conversation; questions from delegated members gather here too |
| Routines or schedules did not run | Whether the computer slept; the Routines page status | Turn on **Keep awake**; a paused rule restarts its count after you resume it |
| The phone cannot connect | Settings → Phone | See the FAQ “The phone cannot connect to the computer?” |
| No system notifications | System settings → Notifications | See the FAQ “No system notifications?” |
| The bot does not answer in the group | Agents → Chat platforms | See the FAQ about a colleague mentioning the bot; the **Questions** record shows what was received |
| Want to run the first-run setup again | Help → Check your setup | Confirm each item as prompted |

## Further reading

- Project home and downloads: GitHub `flyhero/antumi` (installers for every system are under Releases).
- Repository docs: the README (feature overview), `docs/ARCHITECTURE.md` (architecture), `docs/CHANNELS.md` (chat platform connections and the trust model), `docs/MOBILE.md` (phone app and WeChat remote), `docs/PLUGINS.md` (writing plugins) and `docs/REMOTE.md` (remote servers); most of these are in Chinese.
- The online tutorial in Chinese (Feishu; it may be older than the installed version): <https://pcngf3c2fved.feishu.cn/wiki/K5P7wvMOnixyb0kdpoMcgZU3n3e>
- Community: the [Discord server](https://discord.gg/jch2nrv48n), the WeChat group (scan the code on the [community page](https://antumi.top/en/contributors/)) and GitHub issues.

You can open this guide any time from **Help → User guide** at the bottom left.
