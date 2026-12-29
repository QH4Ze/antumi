import { useState, type MouseEvent } from 'react'
import { checkArchiveDiscussion, type Discussion } from '@antumi/protocol'
import { useDiscussionArchiveSupported } from '../core-store'
import { openDiscussionDraft, selectDiscussion } from '../window-store'
import { getLanguage, t } from '../i18n'
import { shortTimeAgo } from '../conversation-state'
import { discussionItem } from '../conversation-list-items'
import { archiveDiscussion, discussionProgress, renameDiscussion, setDiscussionPinned } from '../discussions'
import type { HostKey } from '../../../shared/backend-location'
import { foldGroup, useGroupFolds } from '../conversation-group-folds'
import { hostForNew, useFrontHost } from '../front-host'
import type { RowMark } from '../host-marks'
import { HostScope } from '../host-scope'
import { hostOf } from '../hosts'
import { menuPoint, type MenuPoint } from './ContextMenu'
import { RowQuickActions, type RowQuickAction } from './ConversationActions'
import { ConversationGroupActivity } from './ConversationGroupActivity'
import { DiscussionAvatar } from './DiscussionAvatar'
import { DiscussionContextMenu, discussionTone } from './DiscussionActions'
import { TitleEditor } from './TitleEditor'
import { ChevronDownIcon, GroupChatIcon, PlusIcon } from './icons'
import { Mark, ShortMark } from './HostMark'
import { ItemScope } from './HostScopes'
import { OutOfReachMenu } from './OutOfReach'
import './pinned-discussion-section.css'

// Its fold is kept beside the groups', whatever they are grouped by.
const SECTION_FOLD = 'pinnedDiscussions'

// The ring the agents section draws, named for each tone a group chat has.
const GLYPH = { awaiting: 'awaiting', working: 'running', done: 'done', idle: 'idle' } as const

// The 群聊 section under the agents: each pinned group chat a row that opens it. discussions: as
// pinned-discussion-items arranged them; current: the group chat in front.
export function PinnedDiscussionSection({ discussions, searching, current, now, markOf = () => null, interrupted = () => false }: {
  discussions: readonly Discussion[]
  searching: boolean
  current: string | null
  now: number
  markOf?: (host: HostKey) => RowMark
  interrupted?: (host: HostKey) => boolean
}) {
  const foldedIn = useGroupFolds()
  const front = useFrontHost()
  const [menu, setMenu] = useState<{ discussion: Discussion; at: MenuPoint } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  if (discussions.length === 0) return null
  // A search opens everything, so nothing it found is folded away.
  const held = discussions.map((discussion) => ({ discussion, host: hostOf(discussion.id) ?? front }))
  const hosts = [...new Set(held.map((each) => each.host))]
  const folded = !searching && foldedIn(SECTION_FOLD, hosts)
  const toggle = () => foldGroup(SECTION_FOLD, hosts, !folded)
  const openMenu = (discussion: Discussion, event: MouseEvent<HTMLElement>) => {
    event.preventDefault()
    setMenu({ discussion, at: menuPoint(event) })
  }
  const label = t('PinnedDiscussionSection.title')
  return <section className="conversation-group pinned-discussion-section" data-tree="" aria-label={label}>
    <h3 className="conversation-group-title">
      <button type="button" className="conversation-group-fold" aria-expanded={!folded} onClick={toggle}>
        <span className="conversation-group-mark"><GroupChatIcon /></span>
        <span className="conversation-group-label">{label}</span>
        <span className="count">{discussions.length}</span>
        {folded && <ConversationGroupActivity items={discussions.map(discussionItem)} />}
        <ChevronDownIcon />
      </button>
      <button type="button" className="icon-button conversation-group-new sidebar-add" aria-label={t('DiscussionDraft.newGroupChat')} title={t('DiscussionDraft.newGroupChat')} onClick={() => openDiscussionDraft(hostForNew())}><PlusIcon /></button>
    </h3>
    {!folded && <ul>
      {held.map(({ discussion, host }) => <HostScope key={discussion.id} host={host}>
        <PinnedDiscussionRow discussion={discussion} now={now} active={current === discussion.id} mark={markOf(host)} interrupted={interrupted(host)}
          renaming={renaming === discussion.id} onRenamed={() => setRenaming(null)} menuOpen={menu?.discussion.id === discussion.id} onMenu={openMenu} />
      </HostScope>)}
    </ul>}
    {menu && <ItemScope id={menu.discussion.id}>{interrupted(hostOf(menu.discussion.id) ?? front) ? <OutOfReachMenu at={menu.at} onClose={() => setMenu(null)} /> : <DiscussionContextMenu discussion={menu.discussion} at={menu.at} onClose={() => setMenu(null)} onRename={() => setRenaming(menu.discussion.id)} />}</ItemScope>}
  </section>
}

// One pinned group chat: its members' faces with where it stands on the corner, when it last moved,
// and that in words below its name.
function PinnedDiscussionRow({ discussion, now, active, mark, interrupted, renaming, onRenamed, menuOpen, onMenu }: {
  discussion: Discussion; now: number; active: boolean; mark: RowMark; interrupted: boolean; renaming: boolean; onRenamed: () => void; menuOpen: boolean
  onMenu: (discussion: Discussion, event: MouseEvent<HTMLElement>) => void
}) {
  const archiveSupported = useDiscussionArchiveSupported()
  const { tone, label } = discussionTone(discussion)
  // Who is speaking is said by the dot; the line keeps to which round it is.
  const state = tone === 'working' ? discussionProgress(discussion) : label
  const archived = discussion.archivedAt !== null
  const pinned = discussion.pinnedAt !== null
  const quickActions: RowQuickAction[] = []
  if (!interrupted && !archived) {
    quickActions.push({
      kind: 'pin',
      label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
      active: pinned,
      onClick: () => void setDiscussionPinned(discussion.id, !pinned),
    })
  }
  if (!interrupted && archiveSupported) {
    const blocked = !archived && checkArchiveDiscussion(discussion) !== null
    quickActions.push({
      kind: 'archive',
      label: archived ? t('ArchivedBar.unarchive') : t('ConversationActions.archive'),
      disabled: blocked,
      title: blocked ? t('SidebarDiscussions.waitUntilMembersFinishOrPauseFirst') : undefined,
      onClick: () => void archiveDiscussion(discussion.id, !archived),
    })
  }
  const face = <span className="agent-status-mark pinned-discussion-mark" data-glyph={GLYPH[tone]}>
    <DiscussionAvatar discussion={discussion} />
    {tone !== 'idle' && <span className="pinned-discussion-status" data-tone={tone} role="img" aria-label={label} title={label} />}
  </span>
  const meta = <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><span className="conversation-live" data-state={tone === 'working' ? 'running' : tone}>{state}</span></span>
  if (renaming) return <li className="pinned-discussion">
    <div className="task-row conversation-row pinned-discussion-row" data-renaming>
      {face}
      <span className="conversation-row-title"><TitleEditor title={discussion.title} label={t('DiscussionView.groupChatTitle')} onSave={(title) => void renameDiscussion(discussion.id, title)} onDone={onRenamed} /></span>
      {meta}
    </div>
  </li>
  return <li className="pinned-discussion" data-menu-open={menuOpen || undefined}>
    <button type="button" className="task-row conversation-row pinned-discussion-row" data-discussion-id={discussion.id} aria-current={active} title={discussion.title}
      data-menu-open={menuOpen || undefined} data-interrupted={interrupted || undefined} onClick={() => selectDiscussion(discussion.id)} onContextMenu={(event) => onMenu(discussion, event)}>
      {face}
      <span className="conversation-row-title"><span className="task-row-title">{discussion.title}</span></span>
      <span className="conversation-trailing">
        <span className="conversation-trailing-top">
          <ShortMark mark={mark} interrupted={interrupted} />
          <span className="conversation-age" title={new Date(discussion.updatedAt).toLocaleString(getLanguage())}>{shortTimeAgo(discussion.updatedAt, now)}</span>
        </span>
      </span>
      {meta}
    </button>
    <RowQuickActions actions={quickActions} />
  </li>
}
