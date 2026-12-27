import { z } from 'zod'

// What core says in a chat of the pull request it watches there. Apart from pull-request.ts, which
// needs the conversation this is part of.

export const PULL_REQUEST_HOSTS = ['github', 'gitlab', 'cnb'] as const
export const PullRequestHostKind = z.enum(PULL_REQUEST_HOSTS)
export type PullRequestHostKind = z.infer<typeof PullRequestHostKind>

// Why core stopped waking the agent until the user says something in the chat: three fixes in a row
// that still fail, five wake-ups in a row for comments alone, commits on the branch that are not
// this checkout's, or an agent that could not be woken.
export const PullRequestPause = z.enum(['fixes', 'comments', 'others-pushed', 'undelivered'])
export type PullRequestPause = z.infer<typeof PullRequestPause>

// What happened on a watched pull request, as a line in the chat. names: the checks that failed, or
// who wrote.
export const PullRequestNote = z.object({
  number: z.number().int().positive(),
  host: PullRequestHostKind,
  url: z.string().max(2000),
  event: z.enum(['checks-failed', 'comments', 'conflict', 'checks-passed', 'merged', 'closed', 'paused', 'pushed', 'push-failed']),
  count: z.number().int().nonnegative(),
  names: z.array(z.string().max(200)).max(20),
  paused: PullRequestPause.optional()
})
export type PullRequestNote = z.infer<typeof PullRequestNote>

// Names the message core wakes an agent with, whose line in the chat says what of it matters.
export const PULL_REQUEST_WATCH_PREFIX = 'pr-watch:'

const PAUSE_TEXT: Readonly<Record<PullRequestPause, string>> = {
  fixes: '连续修了 3 次仍没通过', comments: '连续 5 次只因评论被叫醒', 'others-pushed': '别人往这个分支推了提交', undelivered: '没能叫醒智能体'
}

// The same in words, for a client that reads no more of the notice than its text.
export function pullRequestNoteText({ number, host, event, count, names, paused }: PullRequestNote): string {
  const name = `${host === 'gitlab' ? '!' : '#'}${number}`
  const listed = names.length > 0 ? `：${names.join('、')}` : ''
  switch (event) {
    case 'checks-failed': return `${name} 有 ${count} 项检查没通过${listed}`
    case 'comments': return `${name} 有 ${count} 条新评论${listed}`
    case 'conflict': return `${name} 有冲突`
    case 'checks-passed': return `${name} 的检查全部通过`
    case 'merged': return `${name} 已合并`
    case 'closed': return `${name} 已关闭`
    case 'paused': return `${name} 已暂停叫醒：${paused ? PAUSE_TEXT[paused] : ''}`
    case 'pushed': return `已把 ${count} 个提交推送到 ${name}`
    case 'push-failed': return `没能推送到 ${name}${listed}`
  }
}
