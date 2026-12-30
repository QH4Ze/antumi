import { t } from './i18n'
import { openTerminal } from './core-store'
import { showError, showTerminal } from './window-store'
import { runsAtOnce } from './code-commands'
import { coreOf, perHost } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// Where a conversation's code blocks run: its own shell tab, opened in its folder the first time,
// so a `cd` in one block holds for the next. Kept while the window stays open.
export type RunScope = { key: string; cwd: string }

const tabsOf = perHost(() => new Map<string, string>())

async function scopeTerminal(host: HostKey, scope: RunScope) {
  const tabs = tabsOf(host)
  const kept = tabs.get(scope.key)
  const existing = coreOf(host).getState().terminals.find((terminal) => terminal.id === kept && !terminal.conversationId && !terminal.exited)
  if (existing) return existing
  const opened = await openTerminal(host, scope.cwd)
  if (opened) tabs.set(scope.key, opened.id)
  return opened
}

// Brings up the scope's tab and types the command in; one line runs at once, several wait for
// the user's Enter (paste, below, never runs).
export async function runInTerminal(host: HostKey, scope: RunScope, command: string, run = runsAtOnce(command)): Promise<void> {
  const terminal = await scopeTerminal(host, scope)
  if (!terminal) return
  showTerminal(terminal.id)
  const { terminalReady, typeIntoTerminal } = await import('./components/terminal-surface')
  if (!(await terminalReady(terminal.sessionId)) || !typeIntoTerminal(terminal.sessionId, command, run && runsAtOnce(command))) {
    showError(t('codeRun.terminalIsNotReadyTryAgainShortly'))
  }
}
