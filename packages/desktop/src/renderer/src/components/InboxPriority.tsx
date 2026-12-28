import { t } from '../i18n'

// Only classify for colour. Trackers own the label, including its casing and prefix.
function priorityTone(priority: string) {
  const value = priority.trim().toLowerCase().replace(/^priority\s*[:=-]\s*/, '')
  if (/^(p0|urgent|critical|highest|紧急|最高)$/.test(value)) return 'urgent'
  if (/^(p1|high|重要|高)$/.test(value)) return 'high'
  if (/^(p3|p4|low|lowest|低|最低)$/.test(value)) return 'low'
  return 'normal'
}

export function InboxPriority({ priority, detail = false }: { priority: string; detail?: boolean }) {
  return <span className="inbox-priority" data-tone={priorityTone(priority)}>
    {detail ? t('InboxIssueDetail.priority', { priority }) : priority}
  </span>
}
