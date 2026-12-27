import type { SourceIssue } from '@antumi/protocol'
import { t } from '../i18n'

function Person({ name }: { name: string }) {
  const [initial] = Array.from(name)
  const tint = (name.codePointAt(0) ?? 0) % 4
  return <span className="inbox-person" title={name}>
    <span className="inbox-initial" data-tint={tint} aria-hidden="true">{initial}</span>
    <bdi>{name}</bdi>
  </span>
}

export function InboxAssignees({ names, compact = false }: { names: string[] | undefined; compact?: boolean }) {
  if (!names) return null
  const label = t('InboxIssueDetail.assignees')
  return <span className="inbox-role" aria-label={compact ? label : undefined} role="group">
    {!compact && <span>{label}</span>}
    {names.length === 0 ? t('InboxIssueDetail.unassigned') : (compact ? names.slice(0, 1) : names).map((name, index) =>
      <Person key={index} name={name} />)}
    {compact && names.length > 1 && <span title={names.slice(1).join(', ')}>+{names.length - 1}</span>}
  </span>
}

export function InboxPeople({ issue, fallback }: { issue: SourceIssue; fallback: SourceIssue }) {
  const names = issue.assigneeNames ?? fallback.assigneeNames
  const reporter = issue.reporterName ?? fallback.reporterName
  if (!names && !reporter) return null
  return <div className="inbox-people">
    <InboxAssignees names={names} />
    {reporter && <span className="inbox-role"><span>{t('InboxIssueDetail.reporter')}</span><Person name={reporter} /></span>}
  </div>
}
