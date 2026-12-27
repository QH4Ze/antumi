import { conversationAsking, conversationWaiting, PRECHECK_NOT_PASSED, PRECHECK_UNAVAILABLE, type Conversation, type ScheduledRun } from '@antumi/protocol'
import { locale, strings, t } from './i18n'

export function groupedUnderRoutine(conversation: Conversation, routineIds: ReadonlySet<string>): boolean {
  return Boolean(conversation.routineId && routineIds.has(conversation.routineId)
    && !conversationWaiting(conversation) && !conversationAsking(conversation))
}

// Why a run was let pass, where that is a way for it to go and not something that went wrong.
const SKIPPED = new Map([
  ['previous-running', 'skipped'], ['previous-awaiting', 'skippedAwaiting'], [PRECHECK_NOT_PASSED, 'precheckNotPassed'], [PRECHECK_UNAVAILABLE, 'precheckUnavailable']
] as const)

type Run = Pick<ScheduledRun, 'status' | 'outcome' | 'error' | 'quiet'>

export function runStatus(run: Run) {
  const skipped = run.status === 'cancelled' && run.error ? [...SKIPPED].find(([code]) => code === run.error)?.[1] : undefined
  if (skipped) return skipped
  if (run.status === 'started' && run.outcome === 'completed' && run.quiet) return 'quiet'
  return run.status === 'started' ? run.outcome ?? 'running' : run.status
}

export function runStatusLabel(run: Run): string {
  return strings.routineRunStatuses[runStatus(run)]
}

const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })

export function runTime(run: ScheduledRun): string {
  return time.format(run.dueAt ?? run.createdAt)
}

export function runError(run: Pick<ScheduledRun, 'error'>): string | null {
  if (run.error === 'conversation-archived') return t('routineConversationArchived')
  if (run.error === 'provider-route-busy') return t('providerRouteBusy')
  if (run.error === 'chat-busy') return t('chatBusy')
  return run.error === null || [...SKIPPED.keys()].some((code) => code === run.error) ? null : run.error
}

// What the precheck of a skipped run came to, beyond that it did not let the run go; null where
// there is no more to say.
export function precheckText({ precheck }: Pick<ScheduledRun, 'precheck'>): string | null {
  if (!precheck) return null
  if (precheck.problem === 'folder-missing') return t('precheckFolderGone')
  if (precheck.problem === 'command-not-found') return t('precheckCommandGone')
  if (precheck.timedOut) return t('precheckTimedOut')
  return precheck.exitCode === null ? null : t('precheckExit', { code: precheck.exitCode })
}
