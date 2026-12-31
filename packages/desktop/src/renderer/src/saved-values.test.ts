import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, it, vi } from 'vitest'

vi.hoisted(() => vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {} }))

import { HostPreferences } from './host-preferences'
import { Preferences } from './preferences'

// Everything the interface saves is either this computer's or one host's, and says which. A field
// added to Preferences fails here until it is listed: it belongs here only if it means the same on
// every host. One that names a path, an id, a provider or a model, or grants something, goes in
// HostPreferences instead.
const THIS_COMPUTERS = [
  'archivedConversationSort', 'archivedConversationsOpen', 'autoTranslate', 'backdropBlur', 'backdropFit', 'backdropGlassBlur', 'backdropMode',
  'backdropOpacity', 'backdropPreset', 'backdropScope', 'backdropSurfaceOpacity', 'browserCaptureStyles',
  'browserHistoryAgents', 'changedFilesView', 'chatCjkFontFamily', 'chatFont', 'chatFontFamily', 'chatFontSize', 'chatLineHeight',
  'chatParagraphSpacing', 'chatWidth', 'codeCjkFontFamily', 'codeFontFamily', 'colorPrompt', 'conversationActivityFirst', 'conversationDensity', 'conversationGroup',
  'conversationKinds', 'conversationListWidth', 'conversationSort', 'diffLayout', 'discussionSideBySide', 'effortSkin', 'fileTreeWidth', 'foldTurns',
  'gitBranchWidth', 'gitDetailWidth', 'gitGroupByDirectory', 'gitPushRejectedUpdate', 'gitShowRecent', 'gitShowTags', 'helperContext', 'island',
  'language', 'letters', 'markdownTheme', 'markdownThemePacks', 'notifications', 'openBrowserOnTab', 'palette', 'panelShortcuts', 'pauseBackgroundAnimations',
  'petDnd', 'petEdgeSnap', 'petLevel', 'petMiniEdge', 'petMode', 'petNotifyEvents', 'petNotifySound', 'petOpacity', 'petRememberPosition',
  'petSavedPosition', 'petShowHud', 'petShowPermissionBubble', 'petSize', 'petStyle', 'projectIconStyle', 'promptEnhance', 'promptEnhanceRequirements',
  'quotaAdvice', 'readAloud', 'releaseNotesVersion', 'showAbandonedTasks', 'showArchivedConversations', 'showUsage', 'sidebarHidden', 'sidebarMenuCollapsed',
  'sidebarWidth', 'splitRatio', 'starPrompt', 'taskBoardView', 'taskSort', 'terminalFontSize', 'terminalLineHeight', 'theme', 'translateTo', 'usageDisplay', 'voice',
  'wallpaper',
  // The look of the lines; the model that writes them is a host's (danmakuModel).
  'danmaku',
  // A mode every host's agents have or fall back from, picked once for all of them.
  'planRunMode',
  // The computers this window's lists leave out, and whether some are listed by computer.
  'boardHiddenHosts', 'conversationHiddenHosts', 'laterByHost', 'laterHiddenHosts',
  // Which guides this computer's user has been through, not what a host has installed.
  'guideSeen', 'setup', 'firstThingsHidden', 'menuTipDone', 'menuTipAskOn',
  // An app installed here.
  'openWithApp',
  // One look for the whole window, though the plugin that ships it is on some host.
  'pluginPalette',
  // The window's layout: the two side by side may be on two hosts, and conversation ids never repeat.
  'splitLast', 'splitPanes'
]

it('has every preference of this computer listed as such', () => {
  expect(Object.keys(Preferences.shape).sort()).toEqual([...THIS_COMPUTERS].sort())
})

it('has no field that is both', () => {
  expect(Object.keys(HostPreferences.shape).filter((name) => name in Preferences.shape)).toEqual([])
})

// Values outside the preferences, by the file that reads and writes them. What is a host's goes
// through host-storage.ts, so a file is here only for what is not.
const OWN_KEYS: Record<string, string> = {
  'avatar-style.ts': 'the last avatar series chosen on this computer, shared across hosts',
  'host-storage.ts': 'each host\'s values, by host',
  'host-preferences.ts': 'reads the keys of before values were kept by host',
  'preferences.ts': 'this computer\'s preferences',
  'new-work-host.ts': 'which host new things start on, by the host\'s id',
  'web/main.ts': 'the browser\'s sign-in to the web gateway it was served by',
  'web/gateway-api.ts': 'the same sign-in',
  // By the id of a conversation, message, task or group chat, which no two hosts share: whose they are
  // follows from the id. Text not sent yet stays the computer's, being the user's whichever host it goes to.
  'chat-deliveries.ts': 'by conversation id',
  'initial-messages.ts': 'by conversation id',
  'composer-drafts.ts': 'by conversation id, and one for the new conversation page',
  'discussion-composer-drafts.ts': 'by group chat id',
  'diff-comment-drafts.ts': 'by conversation id',
  'unsaved-edits.ts': 'by task id, each with its host',
  'pet-dismissed-failures.ts': 'by conversation id, for the one pet',
  'components/AgentCalls.tsx': 'by conversation id',
  'components/ChatVisualization.tsx': 'by conversation id',
  'desktop-pet-window-state.ts': 'only named in a comment'
}

it('has every other use of localStorage listed with whose its values are', () => {
  const root = import.meta.dirname
  const using = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && /\blocalStorage\b/.test(readFileSync(join(root, file), 'utf8')))
    .map((file) => relative(root, join(root, file)).split(sep).join('/'))
  expect(using.sort()).toEqual(Object.keys(OWN_KEYS).sort())
})
