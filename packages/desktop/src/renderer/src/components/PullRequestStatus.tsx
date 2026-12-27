import { holdsPullRequests, isTaskOver, pullRequestOwner, type Conversation, type PullRequestLink } from '@antumi/protocol'
import { useCallback, useEffect, useState } from 'react'
import { useCore, useHostKey } from '../core-store'
import { t } from '../i18n'
import { pullRequestHeadline } from '../pull-request-headline'
import { livePullRequests, pullRequestName, useConversationPullRequestsSupported, usePullRequests, useUnpushed } from '../pull-requests'
import { useWindow } from '../window-store'
import { CreatePullRequestDialog } from './CreatePullRequestDialog'
import { Popover } from './Popover'
import { projectName } from './ProjectPicker'
import { PullRequestPanel } from './PullRequestPanel'

// The pull requests of the chat's branches, above its composer. While they are on screen core
// follows them closely, and looks the branch up for one opened elsewhere as the chat is opened.
export function ConversationPullRequests({ conversation }: { conversation: Conversation }) {
  const rpc = useCore((state) => state.rpc)
  const supported = useConversationPullRequestsSupported()
  const owner = holdsPullRequests(conversation) ? pullRequestOwner(conversation) : null
  const links = usePullRequests(owner)
  const followed = links.some((link) => link.status?.state !== 'merged' && link.status?.state !== 'closed')
  const wanted = useWindow((state) => state.pullRequestWanted !== null && state.pullRequestWanted === owner)
  const plain = owner !== null && !conversation.taskId && conversation.archivedAt == null
  useEffect(() => {
    if (rpc && supported && plain) void rpc.call('pullRequests.discover', { id: conversation.id }).catch(() => {})
  }, [rpc, supported, plain, conversation.id])
  useEffect(() => {
    if (!rpc || !owner || !followed) return
    void rpc.call('pullRequests.watch', { taskId: owner, open: true }).catch(() => {})
    return () => { void rpc.call('pullRequests.watch', { taskId: owner, open: false }).catch(() => {}) }
  }, [rpc, owner, followed])
  return <>{links.map((link, index) => <PullRequestStatus key={link.repoPath} link={link} movedAt={conversation.updatedAt} place="dock" named={links.length > 1} wanted={wanted && index === 0} />)}</>
}

// A pull request in a word, above the composer or in a task's header; a click opens its panel.
export function PullRequestStatus({ link, movedAt, place, named = false, wanted = false }: { link: PullRequestLink; movedAt: number; place: 'dock' | 'header'; named?: boolean; wanted?: boolean }) {
  const host = useHostKey()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const unpushed = useUnpushed(link, movedAt)
  const { tone, text } = pullRequestHeadline(link, unpushed)
  // A task may still open one: for another of its projects, or after this one was closed.
  const [creating, setCreating] = useState(false)
  const endCreating = useCallback(() => setCreating(false), [])
  const task = useCore((state) => link.of ? undefined : state.tasks[link.taskId])
  const live = livePullRequests(usePullRequests(link.taskId))
  const creatable = task && !isTaskOver(task.status) && task.repos.some((repo) => repo.worktreePath !== null && !repo.reference && !live.some((each) => each.repoPath === repo.path))
  useEffect(() => {
    if (!wanted) return
    setOpen(true)
    useWindow.setState({ pullRequestWanted: null })
  }, [wanted])
  return (
    <span className="menu-anchor pr-status" data-place={place}>
      <button type="button" className="chat-changes" aria-haspopup="dialog" aria-expanded={open} title={link.status?.title} onClick={() => setOpen((shown) => !shown)}>
        {named && <span className="muted">{projectName(host, link.repoPath)}</span>}
        <span className="mono">{pullRequestName(link)}</span>
        <span className="pr-status-text" data-tone={tone}>{text}</span>
      </button>
      {open && (
        <Popover label={t('PullRequest.panel')} side={place === 'dock' ? 'above' : 'below'} onClose={close}>
          <PullRequestPanel link={link} unpushed={unpushed} onClose={close} onCreate={creatable ? () => { close(); setCreating(true) } : undefined} />
        </Popover>
      )}
      {creating && task && <CreatePullRequestDialog task={task} close={endCreating} />}
    </span>
  )
}
