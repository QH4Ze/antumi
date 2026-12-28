import { InboxPriority } from './InboxPriority'
import { InboxAssignees } from './InboxPeople'
import { AnalysisStop, SourceFixStatus } from './SourceFixStatus'
import { AnalysisQuestion } from './SourceQuestion'
import { SupportActions } from './ContactAuthor'
import { AutoInvestigationSummary, AutoInvestigationHistory, autoInvestigationStatus, autoInvestigationReason } from './AutoInvestigationSettings'
import { SourceCommentBadge } from './SourceUpdatesPanel'
import { getLanguage, t, tr } from '../i18n'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { SourceInbox, SourceIssue, Task } from '@antumi/protocol'
import { shallow } from 'zustand/shallow'
import type { HostKey } from '../../../shared/backend-location'
import { useFrontHost, openHostSettings } from '../front-host'
import { HostScope, useHosts, useWorkedOut } from '../host-scope'
import type { CoreState } from '../host-store'
import { RowHostMark } from './HostMark'
import { openConversationDraft, selectConversation, selectTask, setInboxOpen, useCore, useSourceInvestigateSupported, useHostKey, usePerform } from '../core-store'
import { setInboxTab, useWindow } from '../window-store'
import { defaultAgent } from '../default-agent'
import { agentLabel, sourceProblemText } from '../labels'
import { activeInboxes, inboxKey, inboxTab, inboxTypeFilter, investigationProjects, issueTypes, setInboxTypeFilter, type ActiveInbox } from '../source-inboxes'
import { settingsSectionOf } from '../source-settings-route'
import { CloseIcon, GearIcon, InboxIcon, RefreshIcon } from './icons'
import { InboxIssueDetail } from './InboxIssueDetail'
import { SourceAutomationView } from './SourceAutomationView'

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit', hour12: false })

function updatedOn(ms: number): string {
  const date = new Date(ms)
  const day = t('SourceInboxView.monthAndDay', { value1: date.getMonth() + 1, value2: date.getDate() })
  return date.getFullYear() === new Date().getFullYear() ? day : t('SourceInboxView._1782', { value1: date.getFullYear(), day: day })
}

function issueStage(issue: SourceIssue) {
  switch (issue.autoInvestigation?.status) {
    case 'completed': return 'done'
    case 'running':
    case 'preparing': return 'doing'
    case 'waiting-user': return 'waiting'
    case 'failed': return 'failed'
    default: return issue.statusCategory
  }
}

function IssueRing({ issue, analysis }: { issue: SourceIssue; analysis?: string }) {
  const stage = issueStage(issue)
  return (
    <svg className="inbox-ring" data-stage={stage} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <title>{analysis ? [analysis, issue.status].join(' · ') : issue.status}</title>
      <circle cx="10" cy="10" r="7.5" strokeDasharray={stage === 'unknown' ? '2 4' : undefined} />
      {stage === 'doing' && <path d="M10 2.5a7.5 7.5 0 0 1 0 15" />}
      {stage === 'done' && <path d="M6 10l2.7 2.8 5.4-5.6" />}
      {stage === 'waiting' && <path d="M8 7.5v5m4-5v5" />}
      {stage === 'failed' && <path d="M10 6v4.5m0 3.3v.1" />}
    </svg>
  )
}

function IssueRow({ issue, name, busy, investigating = false, selected = false, panelId, onView, children }: { issue: SourceIssue; name: string; busy: boolean; investigating?: boolean; selected?: boolean; panelId?: string; onView?: (trigger: HTMLButtonElement) => void; children: ReactNode }) {
  const title = useRef<HTMLButtonElement>(null)
  const automation = issue.autoInvestigation
  const analysis = automation && autoInvestigationStatus(automation.status, automation.reason)
  const conversationId = automation?.conversationId ?? issue.conversationId
  const agent = useCore((state) => conversationId ? state.conversations[conversationId]?.agent : undefined)
  return (
    <li className="inbox-row" onClick={(event) => {
      if (!onView || !title.current || event.defaultPrevented || window.getSelection()?.type === 'Range') return
      if (event.target instanceof Element && event.target.closest('button, a, input, textarea, select, summary, [role="button"]')) return
      onView(title.current)
    }} aria-busy={busy || undefined} data-selected={selected || undefined}>
      <IssueRing issue={issue} analysis={analysis} />
      <div className="inbox-row-text">
        {onView ? <button type="button" ref={title} className="inbox-row-title inbox-row-view-title" aria-expanded={selected} aria-controls={panelId} onClick={(event) => onView(event.currentTarget)}>{issue.title}</button> : <div className="inbox-row-title">{issue.title}</div>}
        <div className="inbox-row-meta">
          <a className="inbox-key" href={issue.url} target="_blank" rel="noreferrer" data-tooltip={t('SourceInboxView.openIn', { name: name })} data-tooltip-align="start">
            {issue.key}
          </a>
          {issue.priority && <InboxPriority priority={issue.priority} />}
          {issue.type && <span>{issue.type}</span>}
          <span className="inbox-status" data-category={issue.statusCategory}>
            {issue.status}
          </span>
          {issue.updatedAt !== null && <span>{tr('SourceInboxView.updated', { value1: updatedOn(issue.updatedAt) })}</span>}
          {issue.conversationId && <SourceCommentBadge target={{ kind: 'conversation', id: issue.conversationId }} />}
        </div>
        {(automation || investigating) && <div className="inbox-row-automation">
          {agent && <span>{agentLabel(agent)}</span>}
          {automation
            ? <span className="inbox-investigating" data-auto-state={automation.status} title={autoInvestigationReason(automation.reason, automation.message, automation) ?? undefined}>{analysis}</span>
            : <span className="inbox-investigating">{t('SourceInboxView.investigating')}</span>}
          {automation && <AnalysisStop run={automation} />}
          {automation && <AnalysisQuestion run={automation} />}
          {automation?.fix && <SourceFixStatus info={automation.fix} runId={automation.id} />}
        </div>}
      </div>
      <InboxAssignees names={issue.assigneeNames} compact />
      {!onView && <div className="inbox-row-actions">{children}</div>}
    </li>
  )
}

type HostInbox = ActiveInbox & { host: HostKey }

// One tab per inbox. What waits behind the others is out of sight, so each tab carries its count
// and whether its last sync failed.
function InboxTabs({ active, selected }: { active: readonly HostInbox[]; selected: HostInbox }) {
  return (
    <div className="inbox-tabs" role="tablist" aria-label={t('SourceInboxView.taskSources')}>
      {active.map(({ host, key, inbox, name }) => (
        <button key={`${host} ${key}`} type="button" role="tab" aria-selected={key === selected.key && host === selected.host} onClick={() => setInboxTab(host, key)}>
          {name}
          <RowHostMark host={host} />
          {inbox.problem && <span className="inbox-tab-alert" role="img" aria-label={t('SourceInboxView.syncFailed')} />}
          {inbox.items.length > 0 && <span className="count">{inbox.items.length}</span>}
        </button>
      ))}
    </div>
  )
}

// Narrows a long inbox to one kind of issue, as its tracker names them: pull requests or issues,
// bugs or tasks. Only where there are two kinds to tell apart.
function InboxTypeFilter({ types, total, selected, onSelect }: { types: readonly { type: string; count: number }[]; total: number; selected: string | null; onSelect: (type: string | null) => void }) {
  const option = (type: string | null, label: string, count: number) => (
    <button key={type ?? ''} type="button" role="radio" aria-checked={selected === type} onClick={() => onSelect(type)}>
      {label}<span className="count">{count}</span>
    </button>
  )
  return (
    <div className="segmented inbox-type-filter" role="radiogroup" aria-label={t('SourceInboxView.typeFilter')}>
      {option(null, t('SourceInboxView.allTypes'), total)}
      {types.map(({ type, count }) => option(type, type || t('SourceInboxView.otherType'), count))}
    </div>
  )
}

// One source instance's share of the inbox; each issue becomes a task, is looked into in a
// conversation first, or is set aside. Under tabs, the tabs take the place of its name.
function InboxSection({
  inbox,
  name,
  tabs,
  onImported
}: {
  inbox: SourceInbox
  name: string
  tabs?: ReactNode
  onImported: (task: Task) => void
}) {
  const host = useHostKey()
  const perform = usePerform()
  const tasks = useCore((s) => s.tasks)
  const conversations = useCore((s) => s.conversations)
  const investigateSupported = useSourceInvestigateSupported()
  const previewSupported = useCore((s) => s.rpc?.features.includes('source-issue-preview') ?? false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [history, setHistory] = useState(false)
  const [showDismissed, setShowDismissed] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [wantedType, setWantedType] = useState(() => inboxTypeFilter(host, inboxKey(inbox)))
  const types = issueTypes(inbox.items)
  // A type with nothing left waiting falls back to everything, so a filter never hides the inbox.
  const typeFilter = types.length > 1 && types.some(({ type }) => type === wantedType) ? wantedType : null
  const ofType = (issues: readonly SourceIssue[]) => typeFilter === null ? issues : issues.filter((issue) => issue.type === typeFilter)
  const items = ofType(inbox.items)
  const dismissed = ofType(inbox.dismissed)
  const chooseType = (type: string | null) => { setInboxTypeFilter(host, inboxKey(inbox), type); setWantedType(type) }
  const [modal, setModal] = useState(false)
  const layout = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const panelId = useId()
  const visibleIssues = [...items, ...(showDismissed ? dismissed : [])]
  const selectedIndex = visibleIssues.findIndex((issue) => issue.key === selectedKey)
  const selectedIssue = visibleIssues[selectedIndex]
  useEffect(() => {
    const element = layout.current
    if (!element) return
    const measure = () => setModal(element.clientWidth < 960)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (selectedKey && (!selectedIssue || !previewSupported)) setSelectedKey(null)
  }, [selectedKey, selectedIssue, previewSupported])
  const view = (issue: SourceIssue, button: HTMLButtonElement) => { trigger.current = button; setSelectedKey(issue.key) }
  const close = () => { setSelectedKey(null); trigger.current?.focus({ preventScroll: true }) }
  const target = { provider: inbox.provider, instance: inbox.instance }

  const act = async (key: string, action: () => Promise<unknown>) => {
    setBusyKey(key)
    await action()
    setBusyKey(null)
  }
  const importIssue = (key: string) =>
    act(key, async () => {
      const task = await perform((rpc) => rpc.call('sources.import', { ...target, key, agent: defaultAgent(host, tasks, conversations) }))
      if (task) {
        setSelectedKey((selected) => selected === key ? null : selected)
        onImported(task)
      }
    })
  // The new-conversation page, with the issue on it: the agent, projects and mode are picked there.
  const investigate = (issue: SourceIssue) => openConversationDraft(host, investigationProjects(host, inboxKey(inbox)),
    { provider: inbox.provider, instance: inbox.instance, key: issue.key, title: issue.title, url: issue.url, source: name })
  // The conversation looking into it, while it is still here to open.
  const lookedInto = (issue: SourceIssue) => (issue.conversationId && conversations[issue.conversationId] ? issue.conversationId : null)
  const dismiss = (key: string) => act(key, () => perform((rpc) => rpc.call('sources.dismiss', { ...target, key })))
  const restore = (key: string) => act(key, () => perform((rpc) => rpc.call('sources.restore', { ...target, key })))
  const refresh = () => void perform((rpc) => rpc.call('sources.refresh', target))
  const openSettings = () => { openHostSettings(host, settingsSectionOf(inbox.provider)) }
  const selectedConversationId = selectedIssue ? lookedInto(selectedIssue) : null
  const previousIssue = visibleIssues[selectedIndex - 1]
  const nextIssue = visibleIssues[selectedIndex + 1]

  return (
    <section className="inbox-section" data-preview={previewSupported || undefined} aria-label={t('SourceInboxView.inbox', { name: name })}>
      <div ref={layout} className="inbox-layout" data-detail={Boolean(selectedIssue) || undefined} data-modal={modal || undefined}>
        <div className="inbox-issue-list-pane">
          <header className="inbox-section-header">
            {tabs ?? (
              <>
                <h3>{name}</h3>
                <span className="muted">{tr('SourceInboxView.pending', { value1: inbox.items.length })}</span>
              </>
            )}
            <div className="toolbar">
              <span className="muted inbox-synced">
                {inbox.refreshing ? t('SourceInboxView.syncing') : inbox.refreshedAt !== null ? t('SourceInboxView.sync', { value1: clock(inbox.refreshedAt) }) : ''}
              </span>
              <button type="button" className="tool-button" aria-label={t('SourceInboxView.syncNow')} data-tooltip={t('SourceInboxView.syncNow')} aria-busy={inbox.refreshing || undefined} onClick={refresh}>
                <RefreshIcon />
              </button>
              <button type="button" className="tool-button" aria-label={t('SourceInboxView.settings', { name: name })} data-tooltip={t('SourceInboxView.settings', { name: name })} onClick={openSettings}>
                <GearIcon />
              </button>
            </div>
          </header>

          <div className="inbox-section-body" role={tabs ? 'tabpanel' : undefined}>
            {inbox.autoInvestigation?.config.enabled && <div className="inbox-auto-summary"><AutoInvestigationSummary info={inbox.autoInvestigation} /><button type="button" className="link-button" onClick={() => setHistory(true)}>{t('AutoInvestigation.history')}</button></div>}
            {inbox.problem && (
              <p className="inbox-error" role="alert">{tr('SourceInboxView.syncFailed_1794', { reason: sourceProblemText(inbox.problem), link: (children) => <button type="button" className="link-button" onClick={openSettings}>{children}</button> })}<SupportActions error={sourceProblemText(inbox.problem)} /></p>
            )}

            {types.length > 1 && <InboxTypeFilter types={types} total={inbox.items.length} selected={typeFilter} onSelect={chooseType} />}
            {items.length > 0 ? (
              <ul className="inbox-list">
                {items.map((issue) => {
                  const conversationId = lookedInto(issue)
                  return (
                    <IssueRow key={issue.key} issue={issue} name={name} busy={busyKey === issue.key} investigating={conversationId !== null} selected={selectedKey === issue.key} panelId={panelId} onView={previewSupported ? (button) => view(issue, button) : undefined}>
                      {conversationId && (
                        <button type="button" className={previewSupported ? 'button' : 'button primary'} onClick={() => selectConversation(conversationId)}>{t('SourceInboxView.viewConversation')}</button>
                      )}
                      {!issue.investigationTaskId && <button type="button" className={conversationId || previewSupported ? 'button' : 'button primary'} disabled={busyKey !== null} onClick={() => void importIssue(issue.key)}>{t('SourceInboxView.importTask')}</button>}
                      {investigateSupported && !issue.investigationTaskId && !conversationId && (
                        <button type="button" className="button" disabled={busyKey !== null} data-tooltip={t('SourceInboxView.openAReadOnlyConversationToInvestigateFix')} onClick={() => investigate(issue)}>{t('SourceInboxView.investigateInChat')}</button>
                      )}
                      <button type="button" className="button ghost" disabled={busyKey !== null} onClick={() => void dismiss(issue.key)}>{t('SourceInboxView.dismiss')}</button>
                    </IssueRow>
                  )
                })}
              </ul>
            ) : (
              <p className="inbox-empty">
                {inbox.refreshedAt !== null
                  ? t('SourceInboxView.noNewIssuesAllMatchingIssuesHaveBeen')
                  : inbox.problem
                    ? t('SourceInboxView.issuesAppearHereAfterASuccessfulSync')
                    : t('SourceInboxView.runningFirstSync')}
              </p>
            )}

            {dismissed.length > 0 && (
              <div className="inbox-dismissed">
                <button type="button" className="link-button" aria-expanded={showDismissed} onClick={() => setShowDismissed(!showDismissed)}>{t(showDismissed ? 'SourceInboxView.collapseDismissed' : 'SourceInboxView.viewDismissed', { count: dismissed.length })}</button>
                {showDismissed && (
                  <ul className="inbox-list">
                    {dismissed.map((issue) => (
                      <IssueRow key={issue.key} issue={issue} name={name} busy={busyKey === issue.key} selected={selectedKey === issue.key} panelId={panelId} onView={previewSupported ? (button) => view(issue, button) : undefined}>
                        <button type="button" className="button" disabled={busyKey !== null} onClick={() => void restore(issue.key)}>{t('SourceInboxView.restore')}</button>
                      </IssueRow>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
        {selectedIssue && previewSupported && <InboxIssueDetail key={selectedIssue.key} {...target} name={name} issue={selectedIssue} modal={modal} panelId={panelId} onClose={close}
          onPrevious={previousIssue ? () => setSelectedKey(previousIssue.key) : undefined}
          onNext={nextIssue ? () => setSelectedKey(nextIssue.key) : undefined}
        >
          {inbox.dismissed.some((issue) => issue.key === selectedIssue.key)
            ? <button type="button" className="button" disabled={busyKey !== null} onClick={() => void restore(selectedIssue.key)}>{t('SourceInboxView.restore')}</button>
            : <>
              <button type="button" className="button ghost inbox-dismiss" disabled={busyKey !== null} onClick={() => void dismiss(selectedIssue.key)}>{t('SourceInboxView.dismiss')}</button>
              {!selectedIssue.investigationTaskId && (
                <button type="button" className="button" disabled={busyKey !== null} onClick={() => void importIssue(selectedIssue.key)}>{t('SourceInboxView.importTask')}</button>
              )}
              {selectedConversationId
                ? <button type="button" className="button primary" onClick={() => selectConversation(selectedConversationId)}>{t('SourceInboxView.viewConversation')}</button>
                : investigateSupported && !selectedIssue.investigationTaskId && <button type="button" className="button primary" disabled={busyKey !== null} onClick={() => investigate(selectedIssue)}>{t('SourceInboxView.investigateInChat')}</button>}
            </>}
        </InboxIssueDetail>}
      </div>
      {history && <AutoInvestigationHistory provider={inbox.provider} instance={inbox.instance} onClose={() => setHistory(false)} />}
    </section>
  )
}

// Every task source that is set up and signed in: one section, or a tab each once there are two.
// A page of its own, opened from the sidebar, so it closes as the overview does.
function InboxHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="worktrees-header">
      <div className="worktrees-heading">
        <InboxIcon />
        <h2>{t('InboxEntry.inbox_1125')}</h2>
        {children}
      </div>
      <button type="button" className="tool-button" aria-label={t('BackdropPicker.close')} data-tooltip={t('BackdropPicker.close')} onClick={() => setInboxOpen(false)}>
        <CloseIcon />
      </button>
    </header>
  )
}

const inboxState = ({ sources, inboxes, rpc }: CoreState) => ({ sources, inboxes, rpc })

// The sources of every computer. A tracker signed in to on two is two inboxes: each issue becomes a
// task of the one it was found on.
export function SourceInboxView() {
  const front = useFrontHost()
  const each = useHosts(inboxState, shallow)
  const wantedTab = useWindow((s) => s.inboxTab)
  const [imported, setImported] = useState<Task | null>(null)
  const [view, setView] = useState<'issues' | 'automation'>('issues')
  const eachActive = useWorkedOut(each, [], ({ sources, inboxes }, host) => activeInboxes(sources, inboxes).map((entry): HostInbox => ({ ...entry, host })))
  const active = eachActive.flatMap(({ value }) => value)
  const tabbed = active.length > 1
  const wanted = wantedTab ? active.find((entry) => entry.key === wantedTab.key && entry.host === wantedTab.host) : undefined
  const first = inboxTab(active, null)
  const selected = tabbed ? wanted ?? active.find((entry) => entry.key === first) ?? null : null
  // What automatic runs are doing, across sources, once any source has automation on.
  const automated = eachActive.filter(({ host, value }) => each.some((its) => its.host === host && its.value.rpc?.features.includes('source-auto-investigation')) && value.some(({ inbox }) => inbox.autoInvestigation?.config.enabled))
  const automation = automated.length > 0
  const shown = automation ? view : 'issues'

  // Pin the tab once it is shown, so importing its last issue does not switch to another source.
  const selectedHost = selected?.host
  const selectedKey = selected?.key
  useEffect(() => {
    if (selectedHost && selectedKey !== undefined && !wanted) setInboxTab(selectedHost, selectedKey)
  }, [selectedHost, selectedKey, wanted])

  if (active.length === 0) {
    const here = each.find(({ host }) => host === front)?.value
    const first = here?.sources?.[0]
    const installSource = !first && (here?.rpc?.features.includes('plugins') ?? false)
    return (
      <section className="worktrees-page inbox-page" aria-label={t('InboxEntry.inbox_1125')}>
        <InboxHeader />
        <div className="inbox-setup">
          <InboxIcon />
          <p>{installSource ? t('SourceInboxView.installASourcePluginFirst') : t('SourceInboxView.noTaskSourceConnectedConfigureASiteAnd')}</p>
          <button type="button" className="button primary" onClick={() => openHostSettings(front, first ? settingsSectionOf(first.provider) : installSource ? 'plugins' : null)}>{installSource ? t('PluginSettings.installPlugin') : t('SourceInboxView.goToSettings')}</button>
        </div>
      </section>
    )
  }

  return (
    <section className="worktrees-page inbox-page" aria-label={t('InboxEntry.inbox_1125')}>
      <InboxHeader>
        {automation && (
          <div className="segmented inbox-view-switch" role="radiogroup" aria-label={t('SourceAutomation.view')}>
            <button type="button" role="radio" aria-checked={shown === 'issues'} onClick={() => setView('issues')}>{t('SourceAutomation.issues')}</button>
            <button type="button" role="radio" aria-checked={shown === 'automation'} onClick={() => setView('automation')}>{t('SourceAutomation.title')}</button>
          </div>
        )}
      </InboxHeader>
      {shown === 'automation' && automated.map(({ host, value }) => <HostScope key={host} host={host}><SourceAutomationView inboxes={value} /></HostScope>)}
      {shown === 'issues' && imported && (
        <p className="restore-bar" role="status">{tr('SourceInboxView.importedAsTaskChooseItsProjectsNext', { title: imported.title, link: (children) => <button type="button" className="link-button" onClick={() => selectTask(imported.id)}>{children}</button> })}</p>
      )}
      {shown === 'issues' && active
        .filter((entry) => !tabbed || entry === selected)
        .map(({ host, key, inbox, name }) => (
          <HostScope key={`${host} ${key}`} host={host}>
            <InboxSection
              inbox={inbox}
              name={name}
              tabs={selected !== null ? <InboxTabs active={active} selected={selected} /> : undefined}
              onImported={setImported}
            />
          </HostScope>
        ))}
    </section>
  )
}
