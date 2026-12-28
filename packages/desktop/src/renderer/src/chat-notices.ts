import { getLocale, t } from './i18n'
import { antigravityProviderError, CONTEXT_COMPACTED, cursorProviderError, formatTokens } from '@antumi/protocol'

export function isCompaction(text: string): boolean {
  return text === CONTEXT_COMPACTED
}

// Where the context was compacted, with the counts the agent reported on either side.
export function compactionTitle(item: { text: string; compaction?: { before?: number; after?: number; estimated?: boolean } | null }): string {
  if (!isCompaction(item.text)) return item.text
  const before = item.compaction?.before
  const after = item.compaction?.after
  const estimated = item.compaction?.estimated === true
  if (before !== undefined && after !== undefined) {
    const values = { before: formatTokens(before), after: formatTokens(after) }
    return t(estimated ? 'ConversationChat.contextCompactedRangeEstimated' : 'ConversationChat.contextCompactedRange', values)
  }
  if (before !== undefined) {
    const values = { before: formatTokens(before) }
    return t(estimated ? 'ConversationChat.contextCompactedBeforeEstimated' : 'ConversationChat.contextCompactedBefore', values)
  }
  if (after !== undefined) {
    const values = { after: formatTokens(after) }
    return t(estimated ? 'ConversationChat.contextCompactedAfterEstimated' : 'ConversationChat.contextCompactedAfter', values)
  }
  return t('ConversationChat.contextCompacted')
}

export function readableNotice(text: string, noticeId?: string): string {
  // ChatItems.mcpUnreachable keeps the server name in the id, including on replay.
  const server = noticeId?.startsWith('mcp:') ? noticeId.slice(4) : ''
  if (server) return t('chatNotices.mcpUnreachable', { server })
  const trimmed = text.trim()
  const provider = cursorProviderError(trimmed, getLocale()) ?? antigravityProviderError(trimmed, getLocale())
  if (provider && !provider.rest) return provider.summary
  // Older Claude Code notices gave the reset time as epoch seconds after a bar.
  return text.replace(/Claude AI usage limit reached\|(\d{10})/g, (_match, seconds: string) => {
    const at = new Date(Number(seconds) * 1000)
    const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`
    const sameDay = at.toDateString() === new Date().toDateString()
    return t('chatNotices.claudeSUsageLimitWasReachedResets', { value1: sameDay ? '' : t('chatNotices.resetDate', { value1: at.getMonth() + 1, value2: at.getDate() }), time: time })
  })
}

// A notice longer than a line opens onto the rest.
export function noticeSummary(text: string): { first: string; more: boolean } {
  const [first = '', ...rest] = text.split('\n')
  const long = first.length > 160
  return { first: long ? `${first.slice(0, 160)}…` : first, more: long || rest.some((line) => line.trim() !== '') }
}
