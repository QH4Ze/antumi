# Changelog

English release notes start with the version after 2026.12.1. Earlier versions, and changes not released yet, are in the [Chinese changelog](CHANGELOG.md).

## 2026.12.2 — 2026-12-30

### New features

- “Ports” can stop the services of the current task, the conversation or everything listed in one click, after showing which ports and how many processes are affected.
- The overview is now a workbench: handle approvals, questions and replies right there, and open any row as a full conversation in a dialog without leaving for the conversation page.
- A message box floats at the bottom of the overview: pick one of your agents, send the first message and chat in a dialog.
- The overview can move to its own window with the button at its top right, leaving the main window to conversations. Its old place says where it went and can show that window or bring it back. Desktop app only.
- “Settings → Appearance” lets you choose Stardust or Dot matrix for the reasoning effort slider in the model menu. The animation speeds up when Fast is on.
- A plugin's settings can let you pick a folder directly, and the plugin can then open conversations in it without you opening it first. The plugin has to support this.
- Plugins can let you choose a model. The plugin has to support this, and the choice only affects conversations that plugin opens.
- Quota settings let you choose how often each agent's quota is checked: Auto, Hourly or Manual only. With “Manual only” it is checked only when you click “Refresh now”.
- Markdown documents written or changed in a conversation open formatted on your phone when you tap their card in chat. Both the desktop and phone apps need updating.
- The first launch opens a setup page: get an agent ready (you can sign in right there), bring over your earlier work and begin. You can skip it at any time.
- New users can “Start with one thing”: understand a project, make a small change, have another agent review changes or open a group chat. One click fills in the message and you send it.
- Web access can be opened directly at `http://IP:port` on a trusted local network: enter it under “External addresses” and turn on “Allow connections from the local network”. The connection is not encrypted, and this is off by default.
- When a project folder holds several Git repositories, the Git panel lists them (two levels down) so you can pick one to view and work with.
- Plugin pages can play audio and video from your computer. The plugin has to support this.
- “Import sessions” in settings can filter by last activity, from the last 30 days to all history, and load older sessions. (Thanks @ifwlzs)
- The web version can download files from file links in chat and from the file panel, up to 100 MiB each. (Thanks @xuanxuanfeng)
- Right-click a project in the sidebar to pin it, open its folder, mark all as read or change its configuration. You can also add folders to a project that new conversations started with its + open with. (Thanks @QH4Ze)
- Code blocks in chat on the desktop and web have a “Wrap” button, so long lines can be read in a narrow window. (Thanks @Wabull)
- A custom background in Appearance can be set to “Chat only”: it covers the chat page and leaves the sidebar and other panels as they were. (Thanks @Wabull)

### Improvements

- Pull requests still open under automatic review now sit in “Running” or “Awaiting review” on the board and in the phone's task list, not in “Pending”. Their cards can open the conversation directly.
- When a pull request or issue under automatic analysis is merged or closed, its task on the board is completed instead of staying in “Pending”. Ones left over from before are cleaned up too.
- Installing a plugin first lists the environment variables it reads, and the plugin market's details show them too. System variables such as `HOME` are left out.
- The “Schedules” page shows run order, agent and scheduled time more clearly, and recent entries use different icons for started, cancelled and failed.
- “Available updates” groups the app, plugins and agents with icons and old and new versions. Checking for updates and opening settings stay in reach while you scroll.
- The number cards and click filters at the top of the overview are gone: counts sit beside each lane's title, and to-dos are under “Up next”, folded by default.
- “Statistics” is now its own page in the main menu instead of a tab in the overview, and its button in the status bar is gone.
- When a conversation ends, only the quota of the account it used is checked, not every agent's accounts.
- With the interface in English or another non-Chinese language, the release notes shown after an update are in English.
- With the interface in English or another non-Chinese language, you can join Discord directly from the community dialog and from “Settings → Support & feedback”.
- The number of images in one message now follows each agent's own limit: 100 for Claude Code, Codex and OpenCode, 10 for Kiro CLI and 20 for the others. The phone apps still allow 10.
- In the phone apps, tap the header of a card waiting for your answer or approval to fold it, read the conversation and unfold it again. What you filled in is kept.
- Schedules that could not start and routine runs that failed can be dismissed one by one on the overview. They stay in the history.
- An agent set to “Only dispatches” can lead a team, where it still only hands out work and reviews. It still cannot be picked as a member.
- With a lot of past delegations, the desktop and web versions show the conversation list sooner and fill in delegated conversations afterwards. (Thanks @xuanxuanfeng)
- With many past conversations, the web version loads the conversation list faster on slow networks and reconnects less often after sign-in. (Thanks @xuanxuanfeng)
- Hovering over a row in the conversation list shows quick pin and archive buttons on the right. (Thanks @QH4Ze)
- Long conversations stay smoother while an agent replies: messages are no longer all redrawn with every bit of text. (Thanks @QH4Ze)
- Code blocks in the phone apps (Android and iOS) wrap by default. Each one can switch wrapping and copy its original text in one tap. (Thanks @Wabull)
- After Claude Code compacts its context, the divider in chat shows the token counts before and after. (Thanks @Tong-bit-art)

### Fixes

- Codex and other agents installed through nvm and the like are no longer missed because the terminal configuration loads slowly. After installing one, “Check again” finds it without a restart (macOS and Linux).
- Ctrl+V no longer fails to paste in the terminal on Windows, and right-clicking in the desktop app's terminal can copy and paste.
- In a project without Git, clicking a changed file in chat shows that turn's edits instead of wrongly saying it is no longer among the changes.
- With the board filtered by project, creating a task from the board or with ⌘N no longer makes you pick the project again. The filtered one is the default.
- A conversation handling a pull request automatically is no longer stopped midway once it merges or closes the pull request. It finishes up and gives its conclusion.
- After automation stops because an issue changed, sending a message or retrying in the conversation is no longer interrupted at once.
- SSH servers that are slow to sign in no longer stay stuck on “Opening SSH tunnel”, and a failed connection shows the real reason.
- When ZCode fails to create a session, the real reason shows at once instead of after a timeout or as an unrelated log line.
- When your home folder's name contains a space, the first message after a handoff no longer shows Antumi's instructions to the agent.
- When an Antumi relay on the public internet recommends other relays at local or private network IPs, your computer and phone no longer connect to them. (Thanks @QH4Ze)
- When you sign in to a remote MCP server, a server on the public internet can no longer lead Antumi into your private network or this computer. Servers on your own network sign in as before. (Thanks @QH4Ze)
- The push address a phone registers can no longer point at the computer itself, and pushes no longer follow redirects. (Thanks @QH4Ze)
- When a new version of a plugin reads more environment variables, they are listed for you to confirm before updating instead of being read silently. (Thanks @QH4Ze)
- In-app updates no longer run an installer that has no checksum, and an installer that fails the check is deleted at once. (Thanks @QH4Ze)
- Files from a server opened with the default app are now security-checked by macOS and Windows as downloads. Office documents with macros and more disk image formats ask before opening. (Thanks @QH4Ze)
- Before an agent uploads local files to a web page in the built-in browser, the files are listed for you to confirm. Agents that ask by themselves, such as Claude Code, still follow their permission mode. (Thanks @QH4Ze)
- Redirections written without spaces (`echo hi>file`) and inline code in combined flags (`python3 -uc "…"`) can no longer be set to “Allow and remember”. (Thanks @QH4Ze)
- After a chat platform connection is turned off, someone's permission to ask is removed or the connection is locked down again, questions in progress stop reading project files, and delegated results that come back later are not posted there. (Thanks @QH4Ze)
- Copying the files listed in the project configuration into a new worktree no longer writes outside the worktree through symbolic links. (Thanks @QH4Ze)
- Coming back from settings no longer loses what you had just filled in for a new conversation, group chat or routine. (Thanks @QH4Ze)
- Group chat members limited to read-only tools can no longer get around that with calls that have no request ID to run other tools of an MCP server. (Thanks @QH4Ze)
- Pressing Enter while composing with an input method no longer picks a task dependency or branch by mistake. (Thanks @QH4Ze)
- Antigravity (agy's native ACP) retries by itself when it starts without a model list, instead of being stuck on the default model with no reasoning effort to choose. (Thanks @QH4Ze)
- Unsaved edits can still be undone after you switch files or close and reopen the file panel. (Thanks @QH4Ze)
- Closing the new task window asks first if you have typed anything, so pressing Esc by mistake no longer loses the draft. (Thanks @QH4Ze)
- HarmonyOS PC: environment variables whose values contain line breaks are no longer split into other variables, and closing a conversation no longer hangs at times. (Thanks @QH4Ze)
- HarmonyOS PC: when a preview file's address is opened directly in a browser, scripts in the file can no longer read Antumi's data. (Thanks @QH4Ze)
- HarmonyOS PC: files previewed in chat and external web pages can no longer call Antumi's local functions or read its access token. (Thanks @QH4Ze)
- Cleaning up attachments no longer deletes discussion text attachments mentioned only in conversation records, and it stalls the app for less time. (Thanks @QH4Ze)
- Saving the project configuration no longer drops the pull request target branch and draft setting already in `.antumi/project.json`. (Thanks @QH4Ze)
- An agent that exits just as the backend reconnects no longer loses its last reply. (Thanks @QH4Ze)
- Tasks in Japanese, and English tasks that only quote Chinese button names, are no longer taken for Chinese ones. If a task says which language to reply in, agents follow it. (Thanks @QH4Ze)
- Accepting a Codex prompt suggestion no longer puts footers from the end of the reply, such as source counts, into the message box. (Thanks @kyalpha313)
- Delegation records load in batches, so a long history no longer keeps the phone apps from showing members at work. (Thanks @xuanxuanfeng)
- The phone apps (Android, iOS and HarmonyOS) refresh the working state when you open a conversation, so an outdated state no longer keeps messages from being sent to an agent that has stopped. (Thanks @xuanxuanfeng)
- Phone emulators and self-hosted Antumi relays no longer stop because a refused connection drops midway. (Thanks @lenville)
- When Codex calls several tools of the same MCP server at once, an approval card no longer names a different tool. What you allow is what the card says. (Thanks @lenville)
- When watching a pull request, comments from strangers on GitLab and CNB no longer wake the agent. For public CNB repositories the token needs the `repo-manage:r` permission. (Thanks @lenville)
- Agents now ask before installing or starting an app or opening a link in a phone emulator, instead of doing it directly. (Thanks @lenville)
- Your approval for an agent to open a pull request or run a command can no longer be used for a different branch or folder. (Thanks @lenville)
- When an agent checks a pull request, comments, branch names and check names written by others are marked as reference material and no longer mixed into Antumi's own instructions. (Thanks @lenville)
- Memories an agent writes after reading pull request comments, or routine results that contain outside content, now wait for your confirmation instead of taking effect directly. (Thanks @lenville)
- Temporary audio for voice input and read aloud is no longer kept in a fixed folder, so others on a shared Linux computer cannot read it. (Thanks @lenville)
- While a Codex, Pi or omp conversation has a plan awaiting approval, sending an ordinary message no longer counts as approving and running it. The plan still waits for you to confirm on its card. (Thanks @Tong-bit-art)
- Codex leading a team no longer waits idly on its own subagents. It gives the work to team members. (Thanks @Tong-bit-art)
- When a team member is responsible for only some folders, files changed outside them are marked in the result the leader gets. (Thanks @Tong-bit-art)
- When team members, delegations or dispatched tasks return more than 20,000 characters, the result says it was cut and how to read it all, instead of silently losing the rest. (Thanks @Tong-bit-art)
- Before a team's task is submitted for review, the checks in the project configuration run first. If they fail, the output goes back to the leader to fix instead of the task moving straight to review. (Thanks @Tong-bit-art)
- After you add or remove the agents and teams an agent can call, the @ list and delegation in existing conversations no longer stay on the old list. No new conversation is needed. (Thanks @Tong-bit-art)
- Codex, Claude Code and Kiro installed through a Homebrew cask no longer show an unknown source. You can see the latest version and upgrade directly. (Thanks @CJstate)
- After you filter the Tasks page by project in the phone apps (Android, iOS and HarmonyOS), the awaiting review count at the top no longer includes other projects' tasks. (Thanks @Wabull)
- When agents or terminals print a lot in a short time, the backend no longer runs out of memory from data waiting to be sent. (Thanks @LazyBoom)
- With the sidebar collapsed to icons, hovering over “Tasks” now shows its name and how many are waiting for you. (Thanks @f-e-n-g-0531)

### New plugins

- Code Review: review GitHub pull requests in the side panel, with an agent's findings, inline drafts and review submission. (By @QH4Ze)
- Knowledge Archive: after each turn, summarizes the problems and how they were solved into your knowledge base folder. (By @sxgou)
