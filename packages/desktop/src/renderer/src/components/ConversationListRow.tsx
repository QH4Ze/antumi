import { memo, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { shallow } from 'zustand/shallow'
import { checkArchiveDiscussion, checkMoveConversationProject, sourceLabel, type Conversation, type ConversationSearchHit, type Discussion, type LineageNode, type OriginKind, type Task } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { requestChatFind } from '../chat-find-requests'
import { sameItem, taskArchived, type ListItem } from '../conversation-list-items'
import { familySummary, relationLabel } from '../conversation-list-lineage'
import { canSplit } from '../conversation-split'
import { conversationGlyph, conversationState, shortTimeAgo } from '../conversation-state'
import { selectTask, useConversationArchiveSupported, useConversationPinSupported, useCore, useDiscussionArchiveSupported, useTaskRowsSupported } from '../core-store'
import { archiveDiscussion, discussionProgress, renameDiscussion, setDiscussionPinned } from '../discussions'
import { useHostPreferences } from '../host-preferences'
import type { RowMark } from '../host-marks'
import { HostScope, useHostKey } from '../host-scope'
import { getLanguage, t } from '../i18n'
import { agentLabel, STATUS_LABEL } from '../labels'
import { usePreferences, type Preferences } from '../preferences'
import type { PullRequestLine } from '../pull-requests'
import type { ProjectDragSource } from '../sidebar-order'
import { saveTaskText } from '../unsaved-edits'
import { selectDiscussion } from '../window-store'
import { conversationActivity, type TeamStatus } from '../work-activity'
import { ProfileAvatar } from './AgentAvatar'
import { ChannelOrigin } from './ChannelOrigin'
import { ContextUsage } from './ContextUsage'
import { ExecutionEnvironmentBadge } from './ExecutionEnvironmentPicker'
import { archiveConversation, conversationPlacing, pinConversation, renameConversation, RowQuickActions, type RowQuickAction } from './ConversationActions'
import { ConversationGroupActivity } from './ConversationGroupActivity'
import type { useConversationPeek } from './ConversationPeek'
import { ConversationMark } from './ConversationStatus'
import { DiscussionMark, DiscussionMarks } from './DiscussionActions'
import { Mark, ShortMark } from './HostMark'
import { AgentIcon, BoardIcon, ChevronDownIcon } from './icons'
import { PluginBadges } from './PluginBadges'
import { ProjectIcon } from './ProjectIcon'
import { projectName, projectNames } from './ProjectPicker'
import { SourceCommentBadge } from './SourceUpdatesPanel'
import { TitleEditor } from './TitleEditor'

type GroupBy = Preferences['conversationGroup']

// What the list does for its rows, one for all of them and the same from one drawing to the next.
export type RowActions = {
  moveByKey: (row: SortableRow, event: KeyboardEvent<HTMLButtonElement>) => void
  dragStart: (row: SortableRow, event: DragEvent<HTMLButtonElement>) => void
  dragEnd: (row: SortableRow) => void
  peek: ReturnType<typeof useConversationPeek>['rowProps']
  open: (conversation: Conversation, event: MouseEvent) => void
  menu: (id: string, event: MouseEvent<HTMLElement>) => void
  endRename: () => void
  toggleFamily: (host: HostKey, id: string) => void
}

// What may be dragged: into another place of its `scope` where the list is ordered by hand, beside
// the conversation in front (`split`), or to another project.
export type SortableRow = { host: HostKey; id: string; scope?: string; split?: boolean; projectMove?: ProjectDragSource; orderId?: string }

export function sortableProps(row: SortableRow, actions: Pick<RowActions, 'moveByKey' | 'dragStart' | 'dragEnd'>) {
  const { id, scope, split = false, projectMove } = row
  const draggable = Boolean(scope) || split || Boolean(projectMove)
  return {
    draggable,
    'data-sidebar-order-id': scope ? row.orderId ?? id : undefined,
    'aria-keyshortcuts': scope ? 'Alt+ArrowUp Alt+ArrowDown' : undefined,
    onKeyDown: scope ? (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') actions.moveByKey(row, event)
    } : undefined,
    onDragStart: draggable ? (event: DragEvent<HTMLButtonElement>) => actions.dragStart(row, event) : undefined,
    onDragEnd: draggable ? () => actions.dragEnd(row) : undefined
  }
}

// How a row stands among those around it. `origin` names its source unless it sits right under it
// (`relation`, said from the root's side); `family` is a root with what came from it, folded or not.
// `underAgent`: listed under its pinned agent, whose name it need not carry. `project`: the one a row
// may be dragged out of, null for none; undefined where rows are not moved between projects.
export type RowProps = {
  host: HostKey
  item: ListItem
  heading: GroupBy
  // How it says which computer it is on (host-marks.ts), and whether that one is out of reach.
  mark: RowMark
  interrupted: boolean
  now: number
  // What the texts are in, for the row to be drawn anew when that changes.
  language: string
  current: boolean
  renaming: boolean
  menuOpen: boolean
  pane?: number
  origin: string | null
  relation?: OriginKind
  family?: LineageNode<ListItem>
  expanded: boolean
  underAgent: boolean
  orderScope?: string
  project?: string | null
  query: string
  hit?: ConversationSearchHit
  actions: RowActions
}

// Beside a row's title: a child's relation to its root, or a root's family in counts, with what its
// hidden rows are up to while folded.
function RowLineage({ relation, family, expanded }: Pick<RowProps, 'relation' | 'family' | 'expanded'>) {
  if (relation === 'delegated') return null
  if (relation) return <span className="conversation-relation">{relationLabel(relation)}</span>
  if (!family) return null
  const summary = familySummary(family)
  return <>
    <span className="conversation-family-counts"><span className="conversation-family-chip" title={summary}>{summary}</span></span>
    {!expanded && <ConversationGroupActivity items={family.children.map((child) => child.item)} />}
  </>
}

// A root's fold, after its age. Clicked, it folds rather than opens the row; keyboards reach the
// same fold through the row's own toggle (see `row`).
function FamilyFold({ family, expanded, onToggle }: { family: NonNullable<RowProps['family']>; expanded: boolean; onToggle: () => void }) {
  return <span className="conversation-family-fold" data-expanded={expanded || undefined} title={`${expanded ? t('ChatVisualization.collapse') : t('ChatVisualization.expand')} · ${familySummary(family)}`}
    onClick={(event) => { event.stopPropagation(); event.preventDefault(); onToggle() }}>
    <ChevronDownIcon />
  </span>
}

// The list's age, short, with the moment itself on hover.
function Age({ at, now, children }: { at: number; now: number; children?: ReactNode }) {
  return <span className="conversation-age" title={new Date(at).toLocaleString(getLanguage())}>{children}{shortTimeAgo(at, now)}</span>
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query.toLowerCase())
  if (at < 0) return <>{text}</>
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>
}

// Under a project's heading, the primary project goes without saying: only the others it reaches.
export function metaProjects(host: HostKey, paths: readonly string[], underProject: boolean): string | null {
  if (!underProject) return projectNames(host, paths)
  const others = paths.slice(1)
  return others.length > 0 ? `+${others.map((path) => projectName(host, path)).join(t('labels.listSeparator'))}` : null
}

// A saved agent's name stays beside the topic, including when a source mark leads the row.
function ConversationIdentity({ profile }: { profile: Conversation['profile'] }) {
  if (!profile) return null
  return <span className="conversation-identity" title={profile.name} aria-label={`${t('ConversationPeek.agent')}: ${profile.name}`}>
    <span className="conversation-identity-name">{profile.name}</span>
  </span>
}

// The agent by its mark, which reads faster than its name and leaves room for the project; the name
// is its label and tooltip.
// Its agent and projects, then how it stands: while its agent works, what it is on; while it waits
// on the user, what it asked. `heading` is what the group it is listed under is named after, which
// the row leaves out.
// Where it came from, for a row standing apart from its source: 「分叉自「X」」.
function OriginLabel({ label }: { label: string | null }) {
  if (!label) return null
  return <><span className="conversation-row-origin" title={label}>{label}</span>{' · '}</>
}

// How its pull request stands, in place of an idle agent's standing; what waits on the user goes first.
function standing(conversation: Conversation, pull: PullRequestLine | undefined): string {
  const { idle, label } = conversationState(conversation)
  if (!idle || !pull) return label
  return pull.state === 'merged' ? t('PullRequest.row.merged', { name: pull.name }) : t('PullRequest.row.waiting', { name: pull.name, done: pull.done, total: pull.total })
}

function ConversationMeta({ conversation, pull, heading = 'none', origin = null }: { conversation: Conversation; pull?: PullRequestLine; heading?: GroupBy; origin?: string | null }) {
  const host = useHostKey()
  useHostPreferences((p) => p.projectNames)
  const agent = agentLabel(conversation.agent)
  const activity = conversationActivity(conversation, conversation.agent)
  const state = activity?.detail ?? standing(conversation, pull)
  const paths = conversation.projectGroupPath ? [conversation.projectGroupPath, ...conversation.projectPaths.slice(1)] : conversation.projectPaths
  const projects = metaProjects(host, paths, heading === 'project')
  const marked = usePreferences((state) => state.projectIconStyle !== 'folder')
  return (
    <>
      <OriginLabel label={origin} />
      {/* The row's mark already says which source; its name stays in the tooltip. */}
      {conversation.source && <><span className="conversation-source-info" title={sourceLabel(conversation.source)}>{conversation.source.key}</span><span aria-hidden="true">·</span></>}
      {/* Opened for a chat platform's asker, which the title alone does not say. */}
      {conversation.channel && <><span className="conversation-source-info"><ChannelOrigin conversation={conversation} /></span><span aria-hidden="true">·</span></>}
      {conversation.autoInvestigationId && <span className="conversation-auto-label">{t('AutoInvestigation.automatic')}</span>}
      {/* A saved agent's avatar takes the main icon's place, so its agent's logo shows here; a source's
          icon takes it instead, so a saved agent under a source shows its avatar here. */}
      {heading !== 'agent' && (conversation.source && conversation.profile
        ? <span className="conversation-agent" role="img" aria-label={conversation.profile.name} title={conversation.profile.name}><ProfileAvatar profile={conversation.profile} /></span>
        : (conversation.profile || conversation.source) && <span className="conversation-agent" role="img" aria-label={agent} title={agent}><AgentIcon agent={conversation.agent} /></span>)}
      {projects !== null && <><span className="conversation-projects">{marked && heading !== 'project' && paths[0] && <ProjectIcon path={paths[0]} />}{projects}</span>{' · '}</>}
      <ExecutionEnvironmentBadge environment={conversation.executionEnvironment} compact />
      <span className="conversation-live" data-state={activity?.state}>{state}</span>
    </>
  )
}

// A task's row carries the board's icon, as the sidebar's 任务 entry has it, in the same status ring
// as a conversation's mark; the task's own status is the pill in the meta line.
function TaskMark({ task, conversation, team, waiting = false }: { task: Task; conversation: Conversation; team?: TeamStatus; waiting?: boolean }) {
  const unseen = useCore((s) => Boolean(s.unseen[conversation.id]))
  const own = team ? team.glyph === 'idle' && unseen ? 'unseen' : team.glyph : conversationGlyph(conversation, unseen)
  const glyph = own === 'idle' && waiting ? 'waiting' : own
  const state = conversationState(conversation)
  const label = glyph === 'unseen' ? t('ConversationStatus.newActivity') : state.label
  const status = (detail: string) => team ? team.label : `${STATUS_LABEL[task.status]} · ${detail}`
  return (
    <span className="agent-status-mark task-mark" data-glyph={glyph} role="img" aria-label={`${t('sidebar.tasks')} · ${status(label)}`} title={status(state.detail ?? label)}>
      <BoardIcon />
      {glyph !== 'idle' && <span className="agent-status-ring" aria-hidden="true" />}
    </span>
  )
}

// As a conversation's, with the task's status between the projects and how its chat stands.
function TaskMeta({ task, conversation, team, pull, heading = 'none', origin = null }: { task: Task; conversation: Conversation; team?: TeamStatus; pull?: PullRequestLine; heading?: GroupBy; origin?: string | null }) {
  const host = useHostKey()
  useHostPreferences((p) => p.projectNames)
  const agent = agentLabel(conversation.agent)
  const activity = conversationActivity(conversation, conversation.agent)
  const state = activity?.detail ?? standing(conversation, pull)
  const projects = metaProjects(host, task.repos.map((repo) => repo.path), heading === 'project')
  return (
    <>
      <OriginLabel label={origin} />
      {heading !== 'agent' && (conversation.profile
        ? <span className="conversation-agent" role="img" aria-label={conversation.profile.name} title={conversation.profile.name}><ProfileAvatar profile={conversation.profile} /></span>
        : <span className="conversation-agent" role="img" aria-label={agent} title={agent}><AgentIcon agent={conversation.agent} /></span>)}
      {team ? <>
        <span className="conversation-live conversation-task-status" data-state={team.glyph} data-status={task.status}>{team.label}</span>
        {projects !== null && <> · {projects}</>}
      </> : <>
        {projects !== null && <>{projects}{' · '}</>}
        <span className="status-pill conversation-task-status" data-status={task.status}>{STATUS_LABEL[task.status]}</span> · <span className="conversation-live" data-state={activity?.state}>{state}</span>
      </>}
    </>
  )
}

// Its members' marks and where it stands; that it is a group chat, its status mark says.
function DiscussionMeta({ discussion, heading = 'none' }: { discussion: Discussion; heading?: GroupBy }) {
  const host = useHostKey()
  useHostPreferences((p) => p.projectNames)
  const projects = metaProjects(host, discussion.projectPaths, heading === 'project')
  return (
    <>
      <DiscussionMarks discussion={discussion} />
      {projects !== null && <>{projects}{' · '}</>}
      <span className="conversation-live">{discussionProgress(discussion)}</span>
    </>
  )
}

// What a row offers under the pointer: its menu's pin and archive, on the same terms.
export function itemQuickActions(
  item: ListItem,
  support: { pin: boolean; archive: boolean; discussionArchive: boolean; taskRows: boolean }
): RowQuickAction[] {
  const actions: RowQuickAction[] = []
  if (item.kind === 'conversation') {
    const { conversation } = item
    const { archived, busy, ...may } = conversationPlacing(conversation)
    const pinned = conversation.pinnedAt != null
    if (support.pin && may.pin) {
      actions.push({
        kind: 'pin',
        label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
        active: pinned,
        onClick: () => void pinConversation(conversation.id, !pinned),
      })
    }
    if (support.archive && may.archive) {
      actions.push({
        kind: 'archive',
        label: archived ? t('ArchivedBar.unarchive') : t('ConversationActions.archive'),
        disabled: !archived && busy,
        title: !archived && busy ? t('ConversationActions.waitUntilTheAgentFinishesThisTurn') : undefined,
        onClick: () => void archiveConversation(conversation.id, !archived),
      })
    }
    return actions
  }
  if (item.kind === 'discussion') {
    const { discussion } = item
    const archived = discussion.archivedAt !== null
    const pinned = discussion.pinnedAt !== null
    if (!archived) {
      actions.push({
        kind: 'pin',
        label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
        active: pinned,
        onClick: () => void setDiscussionPinned(discussion.id, !pinned),
      })
    }
    if (support.discussionArchive) {
      const blocked = !archived && checkArchiveDiscussion(discussion) !== null
      actions.push({
        kind: 'archive',
        label: archived ? t('ArchivedBar.unarchive') : t('ConversationActions.archive'),
        disabled: blocked,
        title: blocked ? t('SidebarDiscussions.waitUntilMembersFinishOrPauseFirst') : undefined,
        onClick: () => void archiveDiscussion(discussion.id, !archived),
      })
    }
    return actions
  }
  if (support.taskRows && !taskArchived(item.task)) {
    const pinned = item.conversation.pinnedAt != null
    actions.push({
      kind: 'pin',
      label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
      active: pinned,
      onClick: () => void pinConversation(item.conversation.id, !pinned),
    })
  }
  return actions
}

export function ItemQuickActions({ item, withFold, onMenu }: { item: ListItem; withFold?: boolean; onMenu: (event: MouseEvent<HTMLElement>) => void }) {
  const pin = useConversationPinSupported()
  const archive = useConversationArchiveSupported()
  const discussionArchive = useDiscussionArchiveSupported()
  const taskRows = useTaskRowsSupported()
  return <RowQuickActions actions={itemQuickActions(item, { pin, archive, discussionArchive, taskRows })} withFold={withFold} onContextMenu={onMenu} />
}

// A row stands for itself: it is drawn again only as something it shows changes, however many there
// are beside it, on its host or another.
export const ConversationListRow = memo(function ConversationListRow(props: RowProps) {
  const { item } = props
  return <HostScope host={props.host}>
    {item.kind === 'conversation' ? <ConversationRow {...props} conversation={item.conversation} pull={item.pull} />
      : item.kind === 'discussion' ? <DiscussionRow {...props} discussion={item.discussion} />
      : <TaskRow {...props} task={item.task} conversation={item.conversation} team={item.team} pull={item.pull} />}
    {!props.renaming && !props.interrupted && <ItemQuickActions item={item} withFold={Boolean(props.family)} onMenu={(event) => props.actions.menu(item.id, event)} />}
  </HostScope>
}, (a, b) => {
  const { item, family, ...rest } = a
  const { item: nextItem, family: nextFamily, ...next } = b
  return shallow(rest, next) && sameItem(item, nextItem) && sameFamily(family, nextFamily)
})

function sameFamily(a: RowProps['family'], b: RowProps['family']): boolean {
  if (!a || !b) return a === b
  return a.children.length === b.children.length && a.children.every((child, i) => {
    const other = b.children[i]
    return other !== undefined && sameItem(child.item, other.item) && child.origin?.kind === other.origin?.kind
  })
}

function ConversationRow({ conversation, pull, host, heading, mark, interrupted, now, current, renaming, menuOpen, pane, origin, relation, family, expanded, underAgent, orderScope, project, query, hit, actions }: RowProps & { conversation: Conversation; pull?: PullRequestLine }) {
  const meta = <span className="task-row-meta" data-source={Boolean(conversation.source || conversation.channel) || undefined}><Mark mark={mark} interrupted={interrupted} /><ConversationMeta conversation={conversation} pull={pull} heading={heading} origin={origin} /></span>
  // A row that stands for itself carries its own project (null when it has none, as in 无项目); one
  // listed under a pinned agent belongs to that agent, and a task's or a group chat's chat has its
  // project where the task or chat stands.
  const projectMove = project !== undefined && !underAgent && checkMoveConversationProject(conversation) === null
    ? { host, id: conversation.id, title: conversation.title, project, ...(orderScope ? { scope: orderScope } : {}) }
    : undefined
  if (renaming) return <div className="task-row conversation-row" data-renaming>
    <ConversationMark conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      {!underAgent && <ConversationIdentity profile={conversation.profile} />}
      <TitleEditor title={conversation.title} label={t('ConversationList.conversationTitle')} onSave={(title) => void renameConversation(conversation.id, title)} onDone={actions.endRename} />
    </span>
    {meta}
  </div>
  return <button
    type="button"
    className="task-row conversation-row"
    data-conversation-id={conversation.id}
    data-menu-open={menuOpen || undefined}
    data-interrupted={interrupted || undefined}
    aria-current={current}
    {...actions.peek(conversation.id)}
    {...sortableProps({ host, id: conversation.id, scope: orderScope, split: canSplit(conversation), projectMove }, actions)}
    onClick={(event) => {
      if (hit) requestChatFind(conversation.id, query, hit.message)
      actions.open(conversation, event)
    }}
    onContextMenu={(event) => actions.menu(conversation.id, event)}
  >
    <ConversationMark conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      {!underAgent && <ConversationIdentity profile={conversation.profile} />}
      <span className="task-row-title">{conversation.title}</span><SourceCommentBadge target={{ kind: 'conversation', id: conversation.id }} />
      <PluginBadges kind="conversation" id={conversation.id} />
      <RowLineage relation={relation} family={family} expanded={expanded} />
    </span>
    <span className="conversation-trailing">
      <span className="conversation-trailing-top">
        <ShortMark mark={mark} interrupted={interrupted} />
        {pane !== undefined
          ? <span className="pane-chip" data-active={current} aria-label={t('ConversationList.inPane', { value1: pane })}>{pane}</span>
          : <Age at={conversation.updatedAt} now={now} />}
        {family && <FamilyFold family={family} expanded={expanded} onToggle={() => actions.toggleFamily(host, conversation.id)} />}
      </span>
      {conversation.context && <ContextUsage context={conversation.context} showTokens shape="meter" />}
    </span>
    {meta}
    {hit?.snippet && <span className="conversation-snippet"><Highlighted text={hit.snippet} query={query} /></span>}
  </button>
}

// A group chat opens its page: it is not dragged into a split, as its members' conversations are not.
function DiscussionRow({ discussion, host, heading, mark, interrupted, now, current, renaming, menuOpen, orderScope, actions }: RowProps & { discussion: Discussion }) {
  const meta = <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><DiscussionMeta discussion={discussion} heading={heading} /></span>
  if (renaming) return <div className="task-row conversation-row" data-renaming>
    <DiscussionMark discussion={discussion} />
    <TitleEditor title={discussion.title} label={t('DiscussionView.groupChatTitle')} onSave={(title) => void renameDiscussion(discussion.id, title)} onDone={actions.endRename} />
    {meta}
  </div>
  return <button
    type="button"
    className="task-row conversation-row"
    data-discussion-id={discussion.id}
    data-menu-open={menuOpen || undefined}
    data-interrupted={interrupted || undefined}
    aria-current={current}
    {...actions.peek(discussion.id)}
    {...sortableProps({ host, id: discussion.id, scope: orderScope }, actions)}
    onClick={() => selectDiscussion(discussion.id)}
    onContextMenu={(event) => actions.menu(discussion.id, event)}
  >
    <DiscussionMark discussion={discussion} />
    <span className="task-row-title">{discussion.title}</span>
    <Age at={discussion.updatedAt} now={now}><ShortMark mark={mark} interrupted={interrupted} /></Age>
    {meta}
  </button>
}

// A task's row opens the task on its chat, where the task's own header and toolbar are; it is not
// dragged into a split, as its chat cannot stand beside a conversation.
function TaskRow({ task, conversation, team, pull, host, heading, mark, interrupted, now, current, renaming, menuOpen, origin, relation, family, expanded, orderScope, query, hit, actions }: RowProps & { task: Task; conversation: Conversation; team?: TeamStatus; pull?: PullRequestLine }) {
  const meta = <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><TaskMeta team={team} pull={pull} task={task} conversation={conversation} heading={heading} origin={origin} /></span>
  if (renaming) return <div className="task-row conversation-row" data-renaming>
    <TaskMark team={team} task={task} conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      <TitleEditor title={task.title} label={t('NewTaskDialog.taskTitle')} onSave={(title) => saveTaskText(host, task.id, 'title', title)} onDone={actions.endRename} />
    </span>
    {meta}
  </div>
  return <button
    type="button"
    className="task-row conversation-row"
    data-task-id={task.id}
    data-menu-open={menuOpen || undefined}
    data-interrupted={interrupted || undefined}
    aria-current={current}
    {...actions.peek(task.id)}
    {...sortableProps({ host, id: task.id, scope: orderScope }, actions)}
    onClick={() => {
      if (hit) requestChatFind(conversation.id, query, hit.message)
      selectTask(task.id, 'chat')
    }}
    onContextMenu={(event) => actions.menu(task.id, event)}
  >
    <TaskMark team={team} task={task} conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      <span className="task-row-title">{task.title}</span><SourceCommentBadge target={{ kind: 'task', id: task.id }} />
      <PluginBadges kind="task" id={task.id} />
      <RowLineage relation={relation} family={family} expanded={expanded} />
    </span>
    <span className="conversation-trailing">
      <span className="conversation-trailing-top"><ShortMark mark={mark} interrupted={interrupted} /><Age at={Math.max(task.updatedAt, conversation.updatedAt)} now={now} />{family && <FamilyFold family={family} expanded={expanded} onToggle={() => actions.toggleFamily(host, task.id)} />}</span>
      {conversation.context && <ContextUsage context={conversation.context} showTokens shape="meter" />}
    </span>
    {meta}
    {hit?.snippet && <span className="conversation-snippet"><Highlighted text={hit.snippet} query={query} /></span>}
  </button>
}
