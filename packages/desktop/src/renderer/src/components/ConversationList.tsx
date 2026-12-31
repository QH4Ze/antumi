import type { HostKey } from '../../../shared/backend-location'
import { getLanguage, localized, t, tr, useLocale } from '../i18n'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { shallow } from 'zustand/shallow'
import { ConversationSort, type Conversation, type ItemOrigin, type LineageNode, type OriginKind } from '@antumi/protocol'
import { markConversationsRead, openBeside, perform, selectConversation, selectTask, useCore, useSplitPanes } from '../core-store'
import { useWindow } from '../window-store'
import { arrangeItems, compareItems, discussionItem, GROUP_LIMIT, itemArchived, itemConversation, itemOrigin, itemSourceKey, itemTitle, mergePriorities, shownFamilies, shownRows, sortItems, type ItemGroup, type ListItem } from '../conversation-list-items'
import { overviewShown, useOpenTodos } from '../conversation-todos'
import { foldedChildren, originSource, type OriginTarget } from '../conversation-list-lineage'
import { arrangePart, listFeatures, listPreferences, listRows, listState, mergedProjectOrder, mergeGroups, type HostGroup, type ListPart } from '../conversation-list-hosts'
import { foldGroup, useGroupFolds } from '../conversation-group-folds'
import { attentionSummaryMode } from '../attention-summaries'
import { hostForNew, openHostSettings } from '../front-host'
import { showEveryHost, useShownHosts, type ShownHosts } from '../host-filter'
import { useHostMarks, type HostMarks } from '../host-marks'
import { hostName, onHost, useHostLinks, useInterruptedHosts, useSeveralHosts } from '../host-links'
import { HostScope, useEachHost, useHostKey, useHosts, useKept, useWorkedOut } from '../host-scope'
import { coreOf, hostOf } from '../hosts'
import { inOrder } from '../merged-hosts'
import { useMergedProjects, type ProjectPlace } from '../merged-projects'
import { useMessageHits } from '../message-hits'
import { TaskContextMenu } from './TaskActions'
import { DiscussionContextMenu } from './DiscussionActions'
import { canSplit } from '../conversation-split'
import { askConfirm } from '../confirm-dialog'
import { endConversationDrag, startConversationDrag } from '../conversation-drag'
import { moveSidebarItem, type OrderPlace, moveSidebarRowToProject, PINNED_PROJECT_ORDER_SCOPE, PROJECT_ORDER_SCOPE, sidebarChildScope, sidebarGroupOrderKey, sidebarGroupRowScope, sidebarKeyboardMove, unsavedGroups, useSidebarOrderDrag, useSidebarProjectDrag, type ProjectDragSource, type ProjectOrderScope, type ProjectPlacement } from '../sidebar-order'
import { hasPrimaryModifier } from '../shortcut-keys'
import { setHostPreference, useHostPreferences, type HostPreferences } from '../host-preferences'
import { CONVERSATION_DENSITIES, CONVERSATION_GROUPS, CONVERSATION_KINDS, CONVERSATION_SORTS, setPreference, usePreferences, type Preferences } from '../preferences'
import { archiveConversations, beginHandoff, ConversationContextMenu, deleteConversations, newConversation, newConversationInProject } from './ConversationActions'
import { ConversationListRow, sortableProps, type RowActions } from './ConversationListRow'
import { PinnedAgentSection } from './PinnedAgentSection'
import { PinnedDiscussionSection } from './PinnedDiscussionSection'
import { ConversationGroupActivity } from './ConversationGroupActivity'
import { ConversationPeek, DiscussionPeek, useConversationPeek } from './ConversationPeek'
import { ContextMenu, MenuCheckboxItem, MenuItem, menuPoint, MenuRadioItem, MenuSubmenu, type MenuPoint } from './ContextMenu'
import { HostFilterItems, shownHostsText } from './HostFilterPicker'
import { hostColor } from '../host-colors'
import { Mark } from './HostMark'
import { FrontScope, ItemScope } from './HostScopes'
import { OutOfReachMenu } from './OutOfReach'
import { AgentIcon, ArchiveIcon, ChatIcon, CheckIcon, ChevronDownIcon, CloseIcon, FolderIcon, GearIcon, GroupChatIcon, PencilIcon, PinIcon, PlusIcon, SlidersIcon, TrashIcon } from './icons'
import { ProjectIcon } from './ProjectIcon'
import { defaultProjectColor, PROJECT_COLORS, projectColorKey, setProjectColor } from '../project-colors'
import { SidebarSearchField, SidebarSearchToggle } from './SidebarSearch'
import { placesName } from '../project-names'
import { assignProjectMarks } from '../project-marks'
import { FILE_MANAGER } from '../file-actions'
import { activeProjectPlace, canOpenProjectFolder, isProjectPinned, openProjectFolder, pinProject, projectPlacesUnseenIds } from '../project-settings'
import { ProjectConfigDialog } from './ProjectConfigDialog'
import { ProjectEditDialog } from './ProjectEditDialog'

type GroupBy = Preferences['conversationGroup']
type SortBy = Preferences['conversationSort']
type Density = Preferences['conversationDensity']
type Kinds = Preferences['conversationKinds']

const GROUP_LABEL: Record<GroupBy, string> = localized(() => ({ none: t('ConversationList.noGrouping'), project: t('ChatMentionMenu.project'), agent: t('ConversationList.agent'), status: t('ConversationList.runStatus'), month: t('ConversationList.month'), host: t('HostMark.computer') }))
const SORT_LABEL: Record<SortBy, string> = localized(() => ({ recent: t('ConversationList.recentActivity'), created: t('ConversationList.created'), title: t('ConversationList.title'), manual: t('ConversationList.manualOrder') }))
const DENSITY_LABEL: Record<Density, string> = localized(() => ({ comfortable: t('ConversationList.comfortable'), compact: t('ConversationList.compact') }))
const KINDS_LABEL: Record<Kinds, string> = localized(() => ({ all: t('ConversationList.kindsAll'), conversations: t('ConversationList.kindsConversations'), discussions: t('ConversationList.kindsDiscussions'), tasks: t('ConversationList.kindsTasks') }))

// Project folders, pins, agent marks and the group chat mark head their groups; status groups keep a chevron.
function groupMark(group: HostGroup, by: GroupBy) {
  if (group.key === 'pinned') return <PinIcon />
  if (by === 'host') return group.host ? <span className="host-mark-dot" data-project-color={hostColor(group.host)} aria-hidden="true" /> : null
  if (group.agent) return <AgentIcon agent={group.agent} />
  if (group.discussions) return <GroupChatIcon />
  if (by === 'project') return group.project ? <ProjectIcon path={group.project} /> : <FolderIcon />
  return null
}

// The time, a minute at a time, for how long ago each row last changed.
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function ProjectContextMenu({ path, name, places, at, conversations, unseenIds = [], onEdit, onSettings, onClose }: {
  path: string
  name: string
  places?: readonly ProjectPlace[]
  at: MenuPoint
  // The plain conversations the project's group holds; tasks and group chats keep their own menus.
  conversations: readonly Conversation[]
  // Conversations in this project group with unread replies.
  unseenIds?: readonly string[]
  onEdit: () => void
  onSettings?: () => void
  onClose: () => void
}) {
  const host = useHostKey()
  const [colorOpen, setColorOpen] = useState(false)
  const key = projectColorKey(path)
  const chosen = useHostPreferences((state) => state.projectColors[key])
  const pinnedProjects = useHostPreferences((state) => state.pinnedProjects)
  const allPlaces = places && places.length > 0 ? places : [{ host, project: path }]
  const pinned = isProjectPinned(host, path, pinnedProjects) || allPlaces.some((place) => place.host !== host && isProjectPinned(place.host, place.project))
  const fallback = defaultProjectColor(path)
  const activeColor = chosen ?? fallback
  const archivable = conversations.filter((each) => each.archivedAt == null)
  const swatch = (color: string) => <span className="project-color-swatch" data-project-color={color} aria-hidden="true" />
  return (
    <ContextMenu at={at} label={t('GitInspector.actionsFor', { value1: name })} onClose={onClose}>
      <MenuItem
        label={pinned ? t('ConversationList.unpinProject') : t('ConversationList.pinProject')}
        icon={<PinIcon />}
        shortcut="P"
        onSelect={() => {
          for (const place of allPlaces) pinProject(place.host, place.project, !pinned)
          onClose()
        }}
      />
      <MenuItem label={t('ConversationList.editProject')} icon={<PencilIcon />} onSelect={() => {
        onClose()
        onEdit()
      }} />
      {onSettings && (
        <MenuItem
          label={t('ProjectConfigDialog.projectConfiguration')}
          icon={<GearIcon />}
          shortcut="E"
          onSelect={() => {
            onClose()
            onSettings()
          }}
        />
      )}
      <div className="menu-separator" role="separator" />
      <MenuSubmenu
        label={t('ProjectColor.label')}
        icon={swatch(activeColor)}
        value={chosen ? t(`ProjectColor.color.${chosen}`) : t('ProjectColor.default')}
        open={colorOpen}
        onOpen={() => setColorOpen(true)}
        onClose={() => setColorOpen(false)}
      >
        <MenuRadioItem
          label={t('ProjectColor.default')}
          icon={swatch(fallback)}
          checked={!chosen}
          onSelect={() => {
            setProjectColor(host, path, 'default')
            onClose()
          }}
        />
        {PROJECT_COLORS.map((color) => (
          <MenuRadioItem
            key={color}
            label={t(`ProjectColor.color.${color}`)}
            icon={swatch(color)}
            checked={chosen === color}
            onSelect={() => {
              setProjectColor(host, path, color)
              onClose()
            }}
          />
        ))}
      </MenuSubmenu>
      {canOpenProjectFolder(host) && (
        <MenuItem
          label={t('ConversationList.openInFileManager', { FILE_MANAGER: FILE_MANAGER() })}
          icon={<FolderIcon />}
          shortcut="O"
          onSelect={() => {
            onClose()
            void openProjectFolder(host, path)
          }}
        />
      )}
      <div className="menu-separator" role="separator" />
      <MenuItem
        label={t('ConversationList.markAllRead')}
        icon={<CheckIcon />}
        disabled={unseenIds.length === 0}
        onSelect={() => {
          markConversationsRead(unseenIds)
          onClose()
        }}
      />
      {conversations.length > 0 && <>
        <MenuItem
          label={t('ConversationActions.archiveAllInProject')}
          icon={<ArchiveIcon />}
          shortcut="A"
          disabled={archivable.length === 0}
          onSelect={() => {
            onClose()
            void archiveConversations(archivable.map((each) => each.id))
          }}
        />
        <MenuItem label={t('ConversationActions.deleteAllInProject')} icon={<TrashIcon />} danger onSelect={() => {
          onClose()
          void deleteConversations(conversations.map((each) => each.id))
        }} />
      </>}
    </ContextMenu>
  )
}

type ViewMenuProps = { at: MenuPoint; trigger: HTMLElement | null; onClose: () => void }

function ViewMenuButton({ label, children }: { label: string; children: (props: ViewMenuProps) => ReactNode }) {
  const [at, setAt] = useState<MenuPoint | null>(null)
  const close = useCallback(() => setAt(null), [])
  const button = useRef<HTMLButtonElement>(null)
  return <>
    <button
      ref={button}
      type="button"
      className="icon-button sidebar-tool"
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={at !== null}
      data-tooltip={label}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        setAt((current) => current ? null : { x: box.right, y: box.bottom + 4, flipY: box.top - 4 })
      }}
    >
      <SlidersIcon />
    </button>
    {at && children({ at, trigger: button.current, onClose: close })}
  </>
}

// The list spans hosts; the settings it opens are those of the one in front. Left out where the
// backend does not archive on its own.
function AutoArchiveLink({ separated, onClose }: { separated: boolean; onClose: () => void }) {
  const host = useHostKey()
  const archives = useCore((s) => s.chatSettings?.autoArchiveDays !== undefined)
  if (!archives) return null
  return (
    <>
      {separated && <div className="menu-separator" role="separator" />}
      <MenuItem icon={<GearIcon />} label={t('ConversationList.autoArchiveSettings')} onSelect={() => { onClose(); openHostSettings(host, 'conversation') }} />
    </>
  )
}

// kinds: what the list can be kept to, beyond all; the submenu goes when there is only one kind.
// hosts: the computers it shows, chosen and grouped by where there are several.
function ViewMenu({ at, trigger, archived, kinds, hosts, groupBy, onClose }: ViewMenuProps & { archived: number; kinds: readonly Kinds[]; hosts: ShownHosts; groupBy: GroupBy }) {
  const shownKinds = usePreferences((p) => p.conversationKinds)
  const sortBy = usePreferences((p) => p.conversationSort)
  const activityFirst = usePreferences((p) => p.conversationActivityFirst)
  const showArchived = usePreferences((p) => p.showArchivedConversations)
  const density = usePreferences((p) => p.conversationDensity)
  const [open, setOpen] = useState<'kinds' | 'host' | 'group' | 'sort' | 'density' | null>(null)
  const closeSubmenu = () => setOpen(null)
  return (
    <ContextMenu at={at} align="end" trigger={trigger} label={t('ConversationList.groupAndSortConversations')} onClose={onClose}>
      {kinds.length > 2 && (
        <MenuSubmenu label={t('ConversationList.show')} value={KINDS_LABEL[shownKinds]} open={open === 'kinds'} onOpen={() => setOpen('kinds')} onClose={closeSubmenu}>
          {kinds.map((value) => (
            <MenuRadioItem
              key={value}
              label={KINDS_LABEL[value]}
              checked={value === shownKinds}
              onSelect={() => {
                setPreference('conversationKinds', value)
                onClose()
              }}
            />
          ))}
        </MenuSubmenu>
      )}
      {hosts.hosts.length > 1 && (
        <MenuSubmenu label={t('HostMark.computer')} value={shownHostsText(hosts)} open={open === 'host'} onOpen={() => setOpen('host')} onClose={closeSubmenu}>
          <HostFilterItems filter="conversationHiddenHosts" />
        </MenuSubmenu>
      )}
      <MenuSubmenu label={t('ConversationList.groupBy')} value={GROUP_LABEL[groupBy]} open={open === 'group'} onOpen={() => setOpen('group')} onClose={closeSubmenu}>
        {CONVERSATION_GROUPS.filter((value) => value !== 'host' || hosts.hosts.length > 1).map((value) => (
          <MenuRadioItem
            key={value}
            label={GROUP_LABEL[value]}
            checked={value === groupBy}
            onSelect={() => {
              setPreference('conversationGroup', value)
              onClose()
            }}
          />
        ))}
      </MenuSubmenu>
      <MenuSubmenu label={t('ConversationList.sortBy')} value={SORT_LABEL[sortBy]} open={open === 'sort'} onOpen={() => setOpen('sort')} onClose={closeSubmenu}>
        {CONVERSATION_SORTS.map((value) => (
          <MenuRadioItem
            key={value}
            label={SORT_LABEL[value]}
            checked={value === sortBy}
            onSelect={() => {
              setPreference('conversationSort', value)
              onClose()
            }}
          />
        ))}
      </MenuSubmenu>
      <MenuSubmenu label={t('ConversationList.density')} value={DENSITY_LABEL[density]} open={open === 'density'} onOpen={() => setOpen('density')} onClose={closeSubmenu}>
        {CONVERSATION_DENSITIES.map((value) => (
          <MenuRadioItem
            key={value}
            label={DENSITY_LABEL[value]}
            checked={value === density}
            onSelect={() => {
              setPreference('conversationDensity', value)
              onClose()
            }}
          />
        ))}
      </MenuSubmenu>
      {sortBy !== 'manual' && <MenuCheckboxItem label={t('ConversationList.activityFirst')} checked={activityFirst} onSelect={() => setPreference('conversationActivityFirst', !activityFirst)} />}
      {archived > 0 && (
        <>
          <div className="menu-separator" role="separator" />
          <MenuCheckboxItem label={t('ConversationList.showArchived', { archived: archived })} checked={showArchived} onSelect={() => setPreference('showArchivedConversations', !showArchived)} />
        </>
      )}
      <FrontScope><AutoArchiveLink separated={archived === 0} onClose={onClose} /></FrontScope>
    </ContextMenu>
  )
}

export function ArchiveMenu({ at, trigger, onClose, sortBy }: ViewMenuProps & { sortBy: ConversationSort }) {
  return (
    <ContextMenu at={at} align="end" trigger={trigger} label={t('ConversationList.archiveSort')} onClose={onClose}>
      {ConversationSort.options.map((value) => (
        <MenuRadioItem
          key={value}
          label={SORT_LABEL[value]}
          checked={value === sortBy}
          onSelect={() => {
            setPreference('archivedConversationSort', value)
            onClose()
          }}
        />
      ))}
    </ContextMenu>
  )
}

function ArchiveGroup({ items, defaultSort, query, row, current, monthly = false }: {
  items: ListItem[]
  defaultSort: ConversationSort
  query: string
  row: (item: ListItem) => ReactNode
  current: string | null
  monthly?: boolean
}) {
  const sortBy = usePreferences((p) => p.archivedConversationSort) ?? defaultSort
  const savedOpen = usePreferences((p) => p.archivedConversationsOpen)
  const foldedIn = useGroupFolds()
  const [limits, setLimits] = useState<Record<string, number>>({})
  // Reset only the temporary fold so matching rows survive a change of query.
  const [searchOpen, setSearchOpen] = useState(true)
  useLayoutEffect(() => setSearchOpen(true), [query])
  const expanded = query ? searchOpen : savedOpen
  const toggle = () => query ? setSearchOpen(!expanded) : setPreference('archivedConversationsOpen', !expanded)
  const groups = useMemo(() => (monthly && expanded ? arrangeItems(items, 'month', sortBy, { separatePinned: false }) : []), [monthly, expanded, items, sortBy])
  const groupKey = (key: string) => `month:archived:${key}`
  const limitOf = (key: string) => query ? Infinity : limits[key] ?? GROUP_LIMIT
  return (
    <section className="conversation-group conversation-archive" aria-label={t('ConversationList.archived')}>
      <h3 className="conversation-group-title">
        <button type="button" className="conversation-group-fold" aria-expanded={expanded} onClick={toggle}>
          {tr('ConversationList.archived_718', { value1: <ChevronDownIcon />, value2: <span className="count">{items.length}</span> })}
        </button>
        <ViewMenuButton label={t('ConversationList.archiveSort')}>
          {(props) => <ArchiveMenu {...props} sortBy={sortBy} />}
        </ViewMenuButton>
      </h3>
      {expanded && (monthly ? groups.map((group) => {
        const key = groupKey(group.key)
        const hosts = hostsOf(group.items)
        const isFolded = !query && foldedIn(key, hosts)
        const limit = limitOf(key)
        const visible = shownRows(group.items, current, limit)
        const hidden = group.items.length - visible.length
        return <section key={group.key} className="conversation-group conversation-archive-month" aria-label={group.label ?? undefined}>
          <h4 className="conversation-group-title">
            <button type="button" className="conversation-group-fold" aria-expanded={!isFolded} onClick={() => {
              if (!query) foldGroup(key, hosts, !isFolded)
            }}>
              <ChevronDownIcon /><span className="conversation-group-label">{group.label}</span><span className="count">{group.items.length}</span>
            </button>
          </h4>
          {!isFolded && <ul>
            {visible.map(row)}
            {!query && group.items.length > GROUP_LIMIT && <li className="conversation-group-more-row">
              {hidden > 0 && <button type="button" className="conversation-group-more" onClick={() => setLimits((current) => ({ ...current, [key]: limit + GROUP_LIMIT }))}>{t('ConversationList.showMore', { hidden })}<ChevronDownIcon /></button>}
              {limit > GROUP_LIMIT && <button type="button" className="conversation-group-more" data-beside={hidden > 0 || undefined} aria-expanded onClick={() => setLimits((current) => { const { [key]: _removed, ...rest } = current; return rest })}>{t('ConversationList.showLess')}{hidden === 0 && <ChevronDownIcon />}</button>}
            </li>}
          </ul>}
        </section>
      }) : <ul>{sortItems(items, sortBy).map(row)}</ul>)}
    </section>
  )
}

const hostsOf = (items: readonly ListItem[]): HostKey[] => [...new Set(items.flatMap((item) => hostOf(item.id) ?? []))]

const openedFamilies = (p: HostPreferences) => p.expandedConversationFamilies

// One object for as long as the list is there, whose methods do what the list as last drawn does:
// rows hold on to it, and are not drawn anew because the list was.
function useSteady(latest: RowActions): RowActions {
  const now = useRef(latest)
  useLayoutEffect(() => { now.current = latest })
  const [steady] = useState((): RowActions => ({
    moveByKey: (row, event) => now.current.moveByKey(row, event),
    dragStart: (row, event) => now.current.dragStart(row, event),
    dragEnd: (row) => now.current.dragEnd(row),
    peek: (id) => ({
      onPointerEnter: (event) => now.current.peek(id).onPointerEnter(event),
      onPointerLeave: () => now.current.peek(id).onPointerLeave(),
      onPointerDown: () => now.current.peek(id).onPointerDown()
    }),
    open: (conversation, event) => now.current.open(conversation, event),
    menu: (id, event) => now.current.menu(id, event),
    endRename: () => now.current.endRename(),
    toggleFamily: (host, id) => now.current.toggleFamily(host, id)
  }))
  return steady
}

// ← and → walk a family as a tree does: → opens a root, then steps to its first child; ← closes
// an open root, or steps from a child back to its root. Only on the row itself, not while renaming.
const familyKeys = (family: { expanded: boolean; toggle: () => void } | null) => (event: KeyboardEvent<HTMLLIElement>) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (!(event.target instanceof HTMLElement) || !event.target.matches('.conversation-row')) return
  const focusRow = (li: Element | null | undefined) => li?.querySelector<HTMLElement>(':scope > .conversation-row')?.focus()
  if (event.key === 'ArrowRight' && family) {
    event.preventDefault()
    if (family.expanded) focusRow(event.currentTarget.nextElementSibling)
    else family.toggle()
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    if (family?.expanded) family.toggle()
    else if (!family) {
      let root = event.currentTarget.previousElementSibling
      while (root && !root.classList.contains('conversation-family')) root = root.previousElementSibling
      focusRow(root)
    }
  }
}

// Where a row is listed: under which heading, whose project it may be dragged out of (null: none),
// and its place in the order set by hand. `projectTarget` is the project a row of another project
// may be dropped onto beside it.
type RowPlace = { heading: GroupBy; markOf: HostMarks['row']; origin: ItemOrigin | null; orderScope?: string; apart?: OrderPlace[]; project?: string | null; projectTarget?: string; underAgent?: true; relation?: OriginKind; child?: true; family?: { node: LineageNode<ListItem>; expanded: boolean } }
type RevealKeyboardMove = (target: string, through: number) => void

// The conversations, group chats and started tasks of every host, in one list.
export const ConversationList = memo(function ConversationList() {
  // t() reads the language outside React, and memo keeps App's redraw from reaching this.
  useLocale((s) => s.language)
  const now = useMinute()
  const several = useSeveralHosts()
  const interruptedHost = useInterruptedHosts()
  const marksOf = useHostMarks()
  const rowMark = marksOf('none', null).row
  const selected = useWindow((s) => s.selectedConversationId)
  const selectedDiscussion = useWindow((s) => s.selectedDiscussionId)
  const selectedTask = useWindow((s) => s.selectedId)
  const section = useWindow((s) => s.section)
  const panes = useSplitPanes()
  const savedGroup = usePreferences((p) => p.conversationGroup)
  const groupBy = savedGroup === 'host' && !several ? 'project' : savedGroup
  const savedSort = usePreferences((p) => p.conversationSort)
  const sortBy = savedSort === 'manual' ? 'recent' : savedSort
  // An order set by hand stays as it was set.
  const activityFirst = usePreferences((p) => p.conversationActivityFirst) && savedSort !== 'manual'
  const savedKinds = usePreferences((p) => p.conversationKinds)
  const hostFilter = useShownHosts('conversationHiddenHosts')
  const showArchived = usePreferences((p) => p.showArchivedConversations)
  const density = usePreferences((p) => p.conversationDensity)
  const everyHost = useHosts(listState, shallow)
  const states = useKept(hostFilter.narrowed ? everyHost.filter(({ host }) => hostFilter.shown.includes(host)) : everyHost, Object.is)
  const stateOf = (host: HostKey) => states.find((each) => each.host === host)?.value
  const onlyHost = hostFilter.shown.length === 1 ? hostFilter.shown[0] : undefined
  const preferences = useEachHost(useHostPreferences.of, listPreferences, shallow)
  // A host's to-dos count only where its core gathers them and the user keeps them on.
  const openTodos = useOpenTodos(activityFirst)
  const todoHosts = useHosts(overviewShown)
  // Group chats are listed beside conversations where core runs them, and started tasks where core
  // sends their chats; the view menu can keep to one kind.
  const offers = states.map(({ value }) => listFeatures(value, several))
  const kindChoices: readonly Kinds[] = CONVERSATION_KINDS.filter((kind) => (kind !== 'discussions' || offers.some((each) => each.discussions)) && (kind !== 'tasks' || offers.some((each) => each.tasks)))
  const kinds = kindChoices.includes(savedKinds) ? savedKinds : 'all'

  const rows = useWorkedOut(states, [several, getLanguage()], (state) => listRows(state, several))
  useEffect(() => { for (const { host, value } of rows) if (value.projects.length > 0) assignProjectMarks(host, value.projects) }, [rows])

  // Null while the search box is closed. Groups left empty by a search drop out.
  const [query, setQuery] = useState<string | null>(null)
  const needle = query?.trim() ?? ''
  const searching = needle !== ''
  // Only conversations and tasks' chats are searched by what was said; a hit names the chat, which a
  // task's row holds.
  const asked = useKept(states.map(({ host, value: { rpc } }) => ({ host, value: { rpc, includeTasks: rpc !== null && attentionSummaryMode(rpc) === 'complete' && rpc.features.includes('task-conversation-rows') } })), shallow)
  const messageHits = useMessageHits(needle, asked)

  // The open one, a conversation, a group chat or a task, stays in sight in its group.
  const current = section === 'conversations' ? selected : section === 'discussions' ? selectedDiscussion : section === 'tasks' ? selectedTask : null
  const currentHost = hostOf(current)
  const inputs = useKept(states.flatMap(({ host, value: state }) => {
    const saved = preferences.find((each) => each.host === host)?.value
    const held = rows.find((each) => each.host === host)?.value
    const todosShown = todoHosts.find((each) => each.host === host)?.value ?? false
    return saved && held ? [{ host, value: { state, preferences: saved, rows: held, current: host === currentHost ? current : null, hits: messageHits.of(host), ...(todosShown && activityFirst ? { openTodos } : {}) } }] : []
  }), shallow)
  const names = useHostLinks((links) => links)
  const view = { by: groupBy, sort: savedSort, kinds, showArchived, query: needle, several, activityFirst }
  const eachPart = useWorkedOut(inputs, [...Object.values(view), getLanguage(), groupBy === 'host' ? names : null], (input, host) => arrangePart(input, host, view))
  const parts = eachPart.map(({ value }) => value)
  const projects = useMergedProjects()
  const groups = useMemo(() => mergeGroups(eachPart.map(({ value }) => value), { by: groupBy, sort: savedSort, query: needle }, projects), [eachPart, groupBy, savedSort, needle, projects])
  const partOf = (host: HostKey) => eachPart.find((each) => each.host === host)?.value
  const agents = useMemo(() => eachPart.flatMap(({ value }) => value.agents), [eachPart])
  const discussions = useMemo(
    () => inOrder(eachPart.map(({ value }) => value.discussions.map(discussionItem)), compareItems(sortBy, mergePriorities(eachPart.map(({ value }) => value.priorities)))).flatMap((item) => item.kind === 'discussion' ? [item.discussion] : []),
    [eachPart, sortBy]
  )
  // The same list until a part changes, for the archive's own memo to go on.
  const archived = useMemo(() => eachPart.flatMap(({ value }) => value.archived), [eachPart])
  const sum = (count: (part: ListPart) => number) => parts.reduce((total, part) => total + count(part), 0)
  const visibleCount = sum((part) => part.grouped)
  const sectioned = agents.length > 0 || discussions.length > 0
  const manual = savedSort === 'manual' && !searching
  const itemById = (id: string): ListItem | undefined => {
    for (const { value } of rows) {
      const item = value.items.find((each) => each.id === id)
      if (item) return item
    }
  }

  // Opening beside the conversation in front: there has to be one, and another to put next to it.
  const splitWith = (conversation: Conversation): 'right' | 'other' | null => {
    const front = section === 'conversations' && selected ? coreOf(hostOf(selected)).getState().conversations[selected] : undefined
    if (!front || front.id === conversation.id || !canSplit(front) || !canSplit(conversation) || panes?.includes(conversation.id)) return null
    return panes ? 'other' : 'right'
  }

  const sidebar = useRef<HTMLElement>(null)
  const refocus = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!refocus.current) return
    sidebar.current?.querySelector<HTMLButtonElement>(`[data-sidebar-order-id="${CSS.escape(refocus.current)}"]`)?.focus()
    refocus.current = null
  }, [preferences])

  const isProjectOrderScope = (scope: string): scope is ProjectOrderScope => scope === PROJECT_ORDER_SCOPE || scope === PINNED_PROJECT_ORDER_SCOPE
  const orderOf = (host: HostKey, scope: string) => groupBy === 'project' && isProjectOrderScope(scope)
    ? mergedProjectOrder(groups, host, scope)
    : partOf(host)?.scopes.get(scope)
  const moveRow = (host: HostKey, scope: string, id: string, target: string, edge: 'before' | 'after') => {
    const order = orderOf(host, scope)
    if (!order) return
    const latest = useHostPreferences.of(host).getState().conversationSidebarOrder
    const child = scope.startsWith('children:') ? scope.slice('children:'.length) : null
    const projects = isProjectOrderScope(scope)
    const saved = projects ? latest.projects : child ? latest.children[child] : latest.rows[scope]
    const moved = moveSidebarItem(saved ?? [], order, id, target, edge, projects ? unsavedGroups(groupBy) : 'first')
    if (!moved) return
    if (projects) setHostPreference(host, 'conversationSidebarOrder', { ...latest, projects: moved })
    else if (child) setHostPreference(host, 'conversationSidebarOrder', { ...latest, children: { ...latest.children, [child]: moved } })
    else setHostPreference(host, 'conversationSidebarOrder', { ...latest, rows: { ...latest.rows, [scope]: moved } })
  }

  // A row dragged onto another project's group changes that project, which the list then re-derives:
  // its old project keeps its remaining rows and drops out once they are gone.
  const projectMoveOn = (host: HostKey) => groupBy === 'project' && !searching && (stateOf(host)?.rpc?.features.includes('conversation-move-project') ?? false)
  // The agent cannot take its session to another folder, so a slip of the mouse would cost it: ask.
  const moveToProject = async (source: ProjectDragSource, project: string, at?: ProjectPlacement) => {
    const { host } = source
    const confirmed = await askConfirm({
      message: t('ConversationList.moveToProjectConfirm', { value1: source.title, value2: placesName(projects.places(host, project)) }),
      confirm: t('ConversationList.moveToProject'),
    })
    if (!confirmed) return
    const moved = await perform(host, (rpc) => rpc.call('conversations.moveToProject', { id: source.id, projectPath: project }))
    if (!moved || !manual) return
    const latest = useHostPreferences.of(host).getState().conversationSidebarOrder
    const next = moveSidebarRowToProject(latest, source.scope ?? null, `project:${project}`, source.id, at)
    if (next !== latest) setHostPreference(host, 'conversationSidebarOrder', next)
  }
  const projectDrag = useSidebarProjectDrag((source, project) => void moveToProject(source, project))
  const sidebarDrag = useSidebarOrderDrag((source, target) => {
    if (source.scope === target.scope) {
      moveRow(source.host, source.scope, source.id, target.id, target.edge)
      return
    }
    // A conversation dropped on a root row of another project moves there, and sits beside that row;
    // the group's own drop only asks for the project and puts it at the end.
    if (!source.move || target.project == null) return
    projectDrag.finish()
    const current = orderOf(source.host, target.scope) ?? []
    void moveToProject(source.move, target.project, { target: target.id, edge: target.edge, current })
  })

  // A family (a row with what came from it) stays folded until the user opens it.
  const opened = useEachHost(useHostPreferences.of, openedFamilies)
  const familyOpen = (host: HostKey, id: string) => opened.some((each) => each.host === host && each.value.includes(id))
  const toggleFamily = (host: HostKey, id: string) => {
    const { conversations, tasks } = coreOf(host).getState()
    const saved = useHostPreferences.of(host).getState().expandedConversationFamilies
    // Forget rows that are gone, so the list does not grow forever.
    const kept = saved.filter((each) => each !== id && (conversations[each] || tasks[each]))
    setHostPreference(host, 'expandedConversationFamilies', saved.includes(id) ? kept : [...kept, id])
  }
  const openTarget = (target: OriginTarget) => target.kind === 'task' ? selectTask(target.id, 'chat') : selectConversation(target.id)
  // A search opens every group, so nothing it found is folded away.
  const foldedIn = useGroupFolds()
  const foldKey = (key: string) => `${groupBy}:${key}`
  const legacyFoldKey = (group: ItemGroup) => group.project && group.label !== null ? foldKey(`group:${group.label}`) : undefined
  // A project's fold is its lead's: the others know it by paths of their own.
  const foldHosts = (group: HostGroup) => group.host ? [group.host] : group.hosts
  const wasFolded = (group: HostGroup) => {
    const legacy = legacyFoldKey(group)
    return foldedIn(foldKey(group.key), foldHosts(group)) || (legacy !== undefined && foldedIn(legacy, foldHosts(group)))
  }
  const toggleFold = (group: HostGroup) => {
    const folded = wasFolded(group)
    const legacy = legacyFoldKey(group)
    // Carry over a saved fold by name for groups that now have their own path keys.
    if (legacy && foldedIn(legacy, foldHosts(group))) {
      foldGroup(legacy, foldHosts(group), false)
      for (const other of groups) if (other.host === group.host && legacyFoldKey(other) === legacy) foldGroup(foldKey(other.key), foldHosts(other), true)
    }
    foldGroup(foldKey(group.key), foldHosts(group), !folded)
  }
  // How many rows each group shows beyond the first few; a search shows every row anyway.
  const [limits, setLimits] = useState<Record<string, number>>({})
  const limitKey = (group: HostGroup) => `${group.host ?? ''} ${foldKey(group.key)}`
  const limitOf = (group: HostGroup) => searching ? Infinity : limits[limitKey(group)] ?? GROUP_LIMIT
  const showMore = (group: HostGroup) => setLimits((all) => ({ ...all, [limitKey(group)]: limitOf(group) + GROUP_LIMIT }))
  const showLess = (group: HostGroup) => setLimits(({ [limitKey(group)]: _gone, ...rest }) => rest)
  const [menu, setMenu] = useState<{ id: string; at: MenuPoint } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [projectMenu, setProjectMenu] = useState<{ host: HostKey; path: string; startsAt: ProjectPlace; name: string; places: readonly ProjectPlace[]; at: MenuPoint; conversations: Conversation[] } | null>(null)
  const closeProjectMenu = useCallback(() => setProjectMenu(null), [])
  const [editingProject, setEditingProject] = useState<{ host: HostKey; path: string; places: readonly ProjectPlace[] } | null>(null)
  const [configProject, setConfigProject] = useState<{ host: HostKey; path: string } | null>(null)
  const menuItem = menu ? itemById(menu.id) : undefined
  const menuHost = menuItem ? hostOf(menuItem.id) : null
  const menuState = menuHost ? stateOf(menuHost) : undefined
  const menuTarget = menuItem && menuState ? originSource(itemOrigin(menuItem), menuState.conversations, menuState.tasks)?.target : undefined
  const openMenuSource = menuTarget ? () => openTarget(menuTarget) : null
  const { peek, rowProps } = useConversationPeek()
  const peekable = peek && !menu && !renamingId ? peek : null
  const peekedItem = peekable ? itemById(peekable.id) : undefined
  // A task's row peeks at its chat, which is what the row's activity is about.
  const peeked = peekedItem && peekedItem.kind !== 'discussion' ? peekedItem.conversation : undefined
  const peekedDiscussion = peekedItem?.kind === 'discussion' ? peekedItem.discussion : undefined

  // How a group or a family opens to show both positions of a step made by keyboard, by its scope.
  const reveals = new Map<string, RevealKeyboardMove>()
  const revealKey = (host: HostKey, scope: string) => `${host}\n${scope}`
  // A project's key is its path, which another host may have too.
  const projectOrderId = (host: HostKey, id: string) => several ? `${host} ${id}` : id
  const actions = useSteady({
    moveByKey: ({ host, id, scope }, event) => {
      if (!scope) return
      const move = sidebarKeyboardMove(orderOf(host, scope) ?? [], id, event.key === 'ArrowDown' ? 1 : -1)
      if (!move) return
      event.preventDefault()
      // Reveal both affected positions so a step across a fold is visible.
      reveals.get(revealKey(host, scope))?.(move.target, move.revealThrough)
      refocus.current = isProjectOrderScope(scope) ? projectOrderId(host, id) : id
      moveRow(host, scope, id, move.target, move.edge)
    },
    dragStart: ({ host, id, scope, split, projectMove }, event) => {
      if (split) startConversationDrag(event.dataTransfer, id)
      else {
        event.dataTransfer.setData('application/x-antumi-sidebar-row', id)
        event.dataTransfer.effectAllowed = 'move'
      }
      if (projectMove) {
        event.dataTransfer.setData('application/x-antumi-conversation-project', projectMove.id)
        projectDrag.start(projectMove)
      }
      if (scope) sidebarDrag.start({ host, scope, id, move: projectMove })
    },
    dragEnd: ({ split }) => {
      if (split) endConversationDrag()
      sidebarDrag.finish()
      projectDrag.finish()
    },
    peek: rowProps,
    // ⌘-click opens it beside the one in front, as a link opens in a new tab.
    open: (conversation, event) => hasPrimaryModifier(event) && splitWith(conversation) ? openBeside(conversation.id) : selectConversation(conversation.id),
    menu: (id, event) => {
      event.preventDefault()
      setMenu({ id, at: menuPoint(event) })
    },
    endRename: () => setRenamingId(null),
    toggleFamily
  })

  // A family's root carries its fold for keyboards beside the row, never inside it: the row is a button
  // too. It stays out of sight, and shows its focus on the counts the mouse clicks.
  const row = (host: HostKey, item: ListItem, { heading, markOf, origin, orderScope, apart, project, projectTarget, underAgent, relation, child, family }: RowPlace) => {
    const state = stateOf(host)
    const conversation = itemConversation(item)
    const front = item.kind === 'conversation' ? section === 'conversations' && selected === item.id
      : item.kind === 'discussion' ? section === 'discussions' && selectedDiscussion === item.id
      : section === 'tasks' && selectedTask === item.id
    const pane = item.kind === 'conversation' && panes?.includes(item.id) ? panes.indexOf(item.id) + 1 : undefined
    const interrupted = interruptedHost(host)
    const toggle = () => toggleFamily(host, item.id)
    return <li key={item.id} className={family ? 'conversation-family' : child ? 'conversation-family-child' : undefined}
      onKeyDown={family || child ? familyKeys(family ? { expanded: family.expanded, toggle } : null) : undefined}
      {...(orderScope && sidebarDrag.target({ host, scope: orderScope, id: item.id, project: projectTarget }, apart))}>
      <ConversationListRow host={host} item={item} heading={heading} mark={markOf(host)} interrupted={interrupted} now={now} language={getLanguage()}
        current={front} renaming={renamingId === item.id} menuOpen={menu?.id === item.id} pane={pane}
        origin={relation || !state ? null : originSource(origin, state.conversations, state.tasks)?.label ?? null} relation={relation}
        family={family?.node} expanded={family?.expanded ?? false} underAgent={underAgent ?? false} orderScope={orderScope} project={project}
        query={needle} hit={searching && conversation ? messageHits.of(host)?.get(conversation.id) : undefined} actions={actions} />
      {family && <button type="button" className="conversation-family-toggle" aria-expanded={family.expanded} aria-label={t('ConversationList.familyToggle', { value1: itemTitle(item) })} onClick={toggle} />}
    </li>
  }
  const flatRow = (item: ListItem) => {
    const host = hostOf(item.id)
    return host && row(host, item, { heading: 'none', markOf: rowMark, origin: itemOrigin(item) })
  }

  // A family is its root, then what came from it: all of it when opened, else only what waits on
  // the user or is open. A child names the root's side of the relation; one drawn from a sibling
  // further down names its own source instead.
  const familyRows = (host: HostKey, family: LineageNode<ListItem>, place: Pick<RowPlace, 'heading' | 'markOf' | 'underAgent' | 'orderScope' | 'apart' | 'project' | 'projectTarget'>) => {
    if (family.children.length === 0) return [row(host, family.item, { ...place, origin: family.origin })]
    const expanded = familyOpen(host, family.item.id)
    const rootKey = itemSourceKey(family.item)
    const children = expanded ? family.children : foldedChildren(family, current)
    const childScope = place.orderScope ? sidebarChildScope(family.item.id) : undefined
    if (childScope && !expanded) reveals.set(revealKey(host, childScope), (target) => {
      if (!children.some((child) => child.item.id === target)) toggleFamily(host, family.item.id)
    })
    return [
      row(host, family.item, { ...place, origin: family.origin, family: { node: family, expanded } }),
      ...children.map((child) => row(host, child.item, {
        // On the root's own computer, which its row names.
        ...place, projectTarget: undefined, markOf: () => null, origin: child.origin, orderScope: childScope, child: true,
        ...(child.origin?.sourceId === rootKey ? { relation: child.origin.kind } : {})
      }))
    ]
  }

  const agentRowCount = agents.reduce((count, { families }) => count + families.filter((family) => !itemArchived(family.item)).length, 0)
  const rowCount = groups.reduce((count, group) => count + group.families.length, agentRowCount + discussions.length)
  // A row's place in the order set by hand, and the places it is refused in: its group's rows on the
  // other computers, and the other groups, which are not chosen but follow from what the row is. A
  // project's group is chosen, and takes it (projectDrag).
  const rowScope = (group: HostGroup, on: HostKey) => sidebarGroupRowScope({ ...group, project: group.places?.find((place) => place.host === on)?.project ?? group.project }, groupBy)
  const groupScopes = manual && groupBy !== 'project' ? groups.map((group) => sidebarGroupRowScope(group, groupBy)) : []
  const byHand = (group: HostGroup, host: HostKey): Pick<RowPlace, 'orderScope' | 'apart'> => {
    if (!manual) return {}
    const orderScope = rowScope(group, host)
    return {
      orderScope,
      apart: [
        ...group.hosts.flatMap((other) => other === host ? [] : [{ host: other, scope: rowScope(group, other) }]),
        ...groupScopes.flatMap((scope) => scope === orderScope ? [] : [{ host, scope }])
      ]
    }
  }
  // Whose order a group is dragged in: a project's own computer's, or that of the only one listed.
  const groupOrderHost = (group: HostGroup): HostKey | undefined => {
    if (!manual || group.key === 'pinned') return
    if (groupBy === 'project') return group.project ? group.host : undefined
    return groupBy !== 'host' && states.length === 1 ? group.hosts[0] : undefined
  }

  return (
    <nav ref={sidebar} className="conversation-list" data-density={density} aria-label={t('ConversationList.conversations')}>
      <header className="task-list-header">
        <h2 className="sidebar-section-title">
          <span className="sidebar-section-icon"><ChatIcon /></span>
          <span>{t('sidebar.conversations')}</span>
          <span className="count">{rowCount}</span>
        </h2>
        <SidebarSearchToggle
          label={t('ConversationList.searchConversations')}
          query={query}
          onToggle={() => setQuery((current) => (current === null ? '' : null))}
        />
        <ViewMenuButton label={t('ConversationList.groupAndSort')}>
          {(props) => <ViewMenu {...props} archived={sum((part) => part.archivedRows)} kinds={kindChoices} hosts={hostFilter} groupBy={groupBy} />}
        </ViewMenuButton>
        <button type="button" className="icon-button task-list-add sidebar-add" aria-label={t('ConversationList.newConversation')} data-tour-target="new-conversation" onClick={() => newConversation(hostForNew())}><PlusIcon /></button>
      </header>
      {query !== null && (
        <SidebarSearchField label={t('ConversationList.searchConversations')} placeholder={t('ConversationList.titleProjectNameOrChatContent')} query={query} onChange={setQuery} />
      )}
      {kinds !== 'all' && (
        <p className="conversation-list-filter">
          <span>{KINDS_LABEL[kinds]}</span>
          <button type="button" className="icon-button" aria-label={t('ConversationList.showAllKinds')} data-tooltip={t('ConversationList.showAllKinds')} onClick={() => setPreference('conversationKinds', 'all')}><CloseIcon /></button>
        </p>
      )}
      {hostFilter.narrowed && (
        <p className="conversation-list-filter">
          {onlyHost ? <Mark host={onlyHost} interrupted={interruptedHost(onlyHost)} /> : <span>{shownHostsText(hostFilter)}</span>}
          <button type="button" className="icon-button" aria-label={t('HostMark.showAllComputers')} data-tooltip={t('HostMark.showAllComputers')} onClick={() => showEveryHost('conversationHiddenHosts')}><CloseIcon /></button>
        </p>
      )}
      <div id="sidebar-conversations" className="sidebar-section-content">
      <PinnedAgentSection agents={agents} searching={searching} current={section === 'conversations' ? selected : null} now={now} markOf={rowMark} interrupted={interruptedHost}
        // The agent's own row says which computer for all under it.
        rows={(entry) => entry.families.flatMap((family) => familyRows(entry.host, family, { heading: 'none', markOf: () => null, underAgent: true }))} />
      <PinnedDiscussionSection discussions={discussions} searching={searching} current={section === 'discussions' ? selectedDiscussion : null} now={now} markOf={rowMark} interrupted={interruptedHost} />
      {sum((part) => part.held) === 0 || (!searching && visibleCount === 0 && sum((part) => part.putAway) === 0) ? sectioned ? null : <p className="task-list-empty">{kinds === 'discussions' ? t('ConversationList.noGroupChatsYet') : kinds === 'tasks' ? t('ConversationList.noStartedTasksYet') : t('ConversationList.noConversationsYetClickAtTheTopRight')}</p> :
        visibleCount === 0 && archived.length === 0 ? sectioned ? null : messageHits.settled && <p className="task-list-empty">{tr('ConversationList.noConversationsMatch', { needle: needle })}</p> :
        groups.map((group) => {
          if (group.label === null) return <ul key={group.key}>{group.families.map((family) => {
            const host = hostOf(family.item.id)
            return host && row(host, family.item, { heading: 'none', markOf: rowMark, origin: family.origin, ...byHand(group, host) })
          })}</ul>
          const { host, project } = group
          const mark = groupMark(group, groupBy)
          const marks = marksOf(groupBy, group)
          const places: readonly ProjectPlace[] = group.places ?? (host && project ? [{ host, project }] : [])
          const startsAt = activeProjectPlace(places, interruptedHost)
          const isFolded = !searching && wasFolded(group)
          const orderHost = groupOrderHost(group)
          const orderKey = sidebarGroupOrderKey(group, groupBy)
          const limit = limitOf(group)
          const families = shownFamilies(group.families, current, limit)
          if (manual) for (const each of group.hosts) {
            // Its rows start after those of the computers before it.
            const from = group.hosts.length > 1 ? group.families.findIndex((family) => hostOf(family.item.id) === each) : 0
            reveals.set(revealKey(each, rowScope(group, each)), (_target, through) => {
              if (from + through < limit) return
              const next = Math.ceil((from + through + 1) / GROUP_LIMIT) * GROUP_LIMIT
              setLimits((saved) => ({ ...saved, [limitKey(group)]: next }))
            })
          }
          const projectScope = groupBy === 'project' && group.pinned ? PINNED_PROJECT_ORDER_SCOPE : PROJECT_ORDER_SCOPE
          // A whole project group takes a dropped row, heading and empty space alike; a group without a
          // project, as under a pinned agent or 无项目, has nowhere to move it to.
          const drop = places.length > 0 && states.some(({ host }) => projectMoveOn(host)) ? projectDrag.target(places) : {}
          const heading = <h3 className="conversation-group-title" {...(orderHost && sidebarDrag.target({ host: orderHost, scope: projectScope, id: orderKey }, states.flatMap((each) => each.host === orderHost ? [] : [{ host: each.host, scope: projectScope }])))}>
              <button
                type="button"
                className="conversation-group-fold"
                aria-expanded={!isFolded}
                {...(orderHost && sortableProps({ host: orderHost, id: orderKey, scope: projectScope, orderId: projectOrderId(orderHost, orderKey) }, actions))}
                onClick={() => toggleFold(group)}
                onContextMenu={host && project && startsAt ? (event) => {
                  event.preventDefault()
                  setProjectMenu({
                    // The lead's, whose colour the heading shows; what is edited is where ＋ starts.
                    host,
                    path: project,
                    startsAt,
                    name: placesName(places),
                    places,
                    at: menuPoint(event),
                    conversations: group.items.flatMap((item) => item.kind === 'conversation' && !item.conversation.parentConversationId && !item.conversation.squadRunId && !item.conversation.discussionId ? [item.conversation] : [])
                  })
                } : undefined}
              >
                {mark ? <span className="conversation-group-mark">{mark}</span> : <ChevronDownIcon />}
                <span className="conversation-group-label" title={group.places ? places.map((place) => onHost(place.host, place.project)).join('\n') : project}>{group.label}</span>
                {group.pinned && (
                  <span className="conversation-group-pin" title={t('ConversationList.pinnedProject')} aria-label={t('ConversationList.pinnedProject')}>
                    <PinIcon />
                  </span>
                )}
                {host && marks.heading && <Mark host={host} hosts={group.hosts} mark={marks.heading} interrupted={interruptedHost(host)} />}
                <span className="count">{group.families.length}</span>
                {isFolded && <ConversationGroupActivity items={group.items} />}
                {mark && <ChevronDownIcon />}
              </button>
              {startsAt && (
                <button
                  type="button"
                  className="icon-button conversation-group-new sidebar-add"
                  aria-label={t('ConversationList.newConversationIn', { value1: group.label })}
                  title={t('ConversationList.newConversationIn', { value1: group.label })}
                  onClick={() => void newConversationInProject(startsAt.host, startsAt.project)}
                >
                  <PlusIcon />
                </button>
              )}
            </h3>
          return <section key={host ? `${host} ${group.key}` : group.key} className="conversation-group" data-tree={mark ? '' : undefined} aria-label={group.label} {...drop}>
            {host ? <HostScope host={host}>{heading}</HostScope> : heading}
            {!isFolded && <ul>
              {families.flatMap((family) => {
                const its = group.places ? hostOf(family.item.id) : host ?? hostOf(family.item.id)
                if (!its) return []
                // Rows in a project group carry its path; rows in 无项目 carry null and may move to any project.
                const own = group.places?.find((place) => place.host === its)?.project ?? project
                const rowProject = projectMoveOn(its) ? own ?? (group.key === 'pinned' ? undefined : null) : undefined
                return familyRows(its, family, { heading: group.key === 'pinned' ? 'none' : groupBy, markOf: marks.row, ...byHand(group, its), project: rowProject, projectTarget: manual ? own : undefined })
              })}
              {!searching && group.families.length > GROUP_LIMIT && (() => {
                const hidden = group.families.length - families.length
                const more = limit > GROUP_LIMIT
                return (
                  <li className="conversation-group-more-row">
                    {hidden > 0 && (
                      <button type="button" className="conversation-group-more" onClick={() => showMore(group)}>
                        {t('ConversationList.showMore', { hidden })}
                        <ChevronDownIcon />
                      </button>
                    )}
                    {more && (
                      <button type="button" className="conversation-group-more" data-beside={hidden > 0 || undefined} aria-expanded onClick={() => showLess(group)}>
                        {t('ConversationList.showLess')}
                        {hidden === 0 && <ChevronDownIcon />}
                      </button>
                    )}
                  </li>
                )
              })()}
            </ul>}
          </section>
        })}
      {archived.length > 0 && (
        <ArchiveGroup items={archived} defaultSort={sortBy} query={needle} row={flatRow} current={current} monthly={groupBy === 'month'} />
      )}
      </div>
      {peekable && peeked && <ItemScope id={peeked.id}><ConversationPeek conversation={peeked} row={peekable.row} /></ItemScope>}
      {peekable && peekedDiscussion && <ItemScope id={peekedDiscussion.id}><DiscussionPeek discussion={peekedDiscussion} row={peekable.row} /></ItemScope>}
      {projectMenu && <HostScope host={projectMenu.host}>
        <ProjectContextMenu
          path={projectMenu.path}
          name={projectMenu.name}
          places={projectMenu.places}
          at={projectMenu.at}
          conversations={projectMenu.conversations}
          unseenIds={projectPlacesUnseenIds(projects.places(projectMenu.host, projectMenu.path), rows)}
          onEdit={() => setEditingProject({ host: projectMenu.startsAt.host, path: projectMenu.startsAt.project, places: projectMenu.places })}
          onSettings={stateOf(projectMenu.startsAt.host)?.rpc?.features.includes('project-config-edit') ? () => setConfigProject({ host: projectMenu.startsAt.host, path: projectMenu.startsAt.project }) : undefined}
          onClose={closeProjectMenu}
        />
      </HostScope>}
      {editingProject && <HostScope host={editingProject.host}>
        <ProjectEditDialog
          projectPath={editingProject.path}
          places={editingProject.places}
          onClose={() => setEditingProject(null)}
        />
      </HostScope>}
      {configProject && <HostScope host={configProject.host}>
        <ProjectConfigDialog
          projectPath={configProject.path}
          onClose={() => setConfigProject(null)}
        />
      </HostScope>}
      {menu && menuItem && menuHost && <HostScope host={menuHost}>{interruptedHost(menuHost) ? <OutOfReachMenu at={menu.at} onClose={closeMenu} /> : <>
        {menuItem.kind === 'conversation' && (
          <ConversationContextMenu
            conversation={menuItem.conversation}
            at={menu.at}
            onClose={closeMenu}
            onRename={() => setRenamingId(menuItem.id)}
            onHandoff={() => beginHandoff(menuItem.conversation)}
            split={splitWith(menuItem.conversation)}
            onOpenSource={openMenuSource}
          />
        )}
        {menuItem.kind === 'discussion' && (
          <DiscussionContextMenu discussion={menuItem.discussion} at={menu.at} onClose={closeMenu} onRename={() => setRenamingId(menuItem.id)} />
        )}
        {menuItem.kind === 'task' && (
          <TaskContextMenu task={menuItem.task} chat={menuItem.conversation} at={menu.at} onClose={closeMenu} onRename={() => setRenamingId(menuItem.id)} onOpenSource={openMenuSource} />
        )}
      </>}</HostScope>}
    </nav>
  )
})
