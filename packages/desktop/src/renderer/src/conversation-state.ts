import { t } from './i18n'
import { reasonText, sourceProblemText } from './labels'
import { conversationStanding, type Conversation } from '@antumi/protocol'

// Protocol's reading of a conversation, which this puts into words.
export { conversationGlyph, delegationNeedsInput, type ConversationGlyph } from '@antumi/protocol'

// `idle` is nothing going on and nothing to answer: the mark says it alone where there is no room for words.
export type ConversationState = { label: string; running: boolean; failed: boolean; idle?: true; detail: string | null }

// How long ago, as the list says it: short, and a date past a week.
export function timeAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return t('conversationState.justNow')
  if (minutes < 60) return t('conversationState.minutesAgo', { minutes: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('conversationState.hoursAgo', { hours: hours })
  const days = Math.floor(hours / 24)
  if (days < 7) return t('conversationState.daysAgo', { days: days })
  const date = new Date(at)
  return t('SourceInboxView.monthAndDay', { value1: date.getMonth() + 1, value2: date.getDate() })
}

// The sidebar's age: a number and a unit, as narrow as a column can be (`3m`, `2h`, `5d`).
export function shortTimeAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return t('conversationState.now')
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

// One wording for the list, the header and grouping. A conversation has no stopped state: its
// agent starts again with the next message and goes when idle, so what it is doing, or how it
// last failed, is all there is to say.
export function conversationState(conversation: Conversation): ConversationState {
  const { lastExit, preparing } = conversation
  switch (conversationStanding(conversation)) {
    case 'fetch-failed': return { label: t('conversationState.issueNotFetched'), running: false, failed: true, detail: preparing ? preparingError(preparing) : null }
    case 'fetching': return { label: t(preparing?.step === 'images' ? 'conversationState.fetchingImages' : 'conversationState.fetchingIssue'), running: true, failed: false, detail: t('conversationState.agentStartsOnceTheIssueIsIn') }
    case 'awaiting': return { label: t('conversationState.awaitingApproval'), running: true, failed: false, detail: t('attention.agentNeedsYourApprovalOrAnswer') }
    case 'held': return { label: t('conversationState.delegationNeedsInput'), running: false, failed: false, detail: null }
    case 'starting': return { label: t('conversationState.starting'), running: true, failed: false, detail: t('conversationState.preparingAgentYourMessageWillBeSentAfterward') }
    case 'running': return { label: t('ConversationList.running'), running: true, failed: false, detail: null }
    case 'delegating': return { label: t('AgentProfiles.delegating'), running: true, failed: false, detail: t('AgentProfiles.calls') }
    // A question the agent asked in passing, still open after its turn.
    case 'asking': return { label: t('ChatWorking.waitingForYourAnswer'), running: false, failed: false, detail: t('conversationState.agentHasAQuestionForYouAnswerIn') }
    case 'crashed': return { label: t('SettingsPage.unexpectedExit'), running: false, failed: true, detail: t('attention.agentExitedUnexpectedlyCodeSendAMessageTo', { value1: lastExit?.code ?? 0 }) }
    case 'idle': return { label: t('SquadWorkPanel.idle'), running: false, failed: false, idle: true, detail: t('conversationState.sendAMessageToContinue') }
  }
}

// Why an issue's fetch stopped, in the words the reason has here; the core's own words otherwise.
export function preparingError(preparing: NonNullable<Conversation['preparing']>): string {
  // The core's words tell a plugin handshake from a network timeout, as the inbox's problem line does.
  if (preparing.reason === 'source-request-failed' && preparing.error) return sourceProblemText({ code: 'request-failed', message: preparing.error })
  return preparing.reason ? reasonText(preparing.reason, preparing.error ?? '') : preparing.error ?? ''
}
