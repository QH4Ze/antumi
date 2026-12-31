import { useEffect, useMemo, type JSX } from 'react'
import type { ChatItem, Conversation, Task } from '@antumi/protocol'
import type { ActionableTarget } from '../attention'
import { pathShortener } from '../chat-state'
import { useWatchedChat } from '../chat-watch'
import { perform, useCore, useHostKey } from '../core-store'
import { dismissError, useWindow } from '../window-store'
import { t, useLocale } from '../i18n'
import { useAgentIdentity } from '../agent-identity'
import { usePreferences } from '../preferences'
import { projectName } from '../project-names'
import { popupKind, popupLabel, type PopupEntry, type PopupKind } from '../request-popup'
import { ChatSurfaceContext, type ChatSurface } from './chat-surface'
import { hasUnfinishedDependencies } from './task-plan-actions'
import { RowHostMark } from './HostMark'
import { ItemScope } from './HostScopes'
import { PendingRequests } from './PendingRequests'
import { ChatRoots } from './ChatMarkdown'
import type { RequestItem } from './ChatRequestCards'
import { ChatPaths } from './ChatToolCard'
import { scheduleErrorToastDismiss } from './ErrorToast'
import { ProfileAvatar } from './AgentAvatar'
import { AgentIcon, ChevronRightIcon, CloseIcon, DocumentIcon, HelpIcon, LockIcon, PopInIcon } from './icons'
import './pet-companion.css'
import type { HostKey } from '../../../shared/backend-location'

type StateItem = Extract<ChatItem, { kind: 'state' }>
const KIND_ICON: Record<PopupKind, JSX.Element> = {
  question: <HelpIcon />,
  plan: <DocumentIcon />,
  permission: <LockIcon />
}

function buildSurface(host: HostKey, entry: PopupEntry, conversation: Conversation | undefined, tasks: Record<string, Task>, onOpenTarget: (target: ActionableTarget) => void): ChatSurface {
  const open = () => onOpenTarget(entry.target)
  const { target } = entry
  const task = target.kind === 'task' ? tasks[target.id] : undefined
  return {
    inspector: target.kind === 'task' ? 'task' : 'conversation',
    showPlan: open,
    showChanges: open,
    showFileChange: open,
    inProject: () => false,
    showBrowser: open,
    changes: null,
    changesHint: '',
    prepareSend: async () => false,
    sendBlocker: null,
    planSaveReason: task && conversation?.planOnly && hasUnfinishedDependencies(task, tasks) ? 'dependencies' : undefined,
    savePlan: target.kind === 'task' && conversation?.planOnly
      ? async (item) => {
          await perform(host, (rpc) => rpc.call('tasks.savePlan', { id: target.id, stageId: item.stageId, requestId: item.requestId }))
        }
      : null,
    planNote: () => null,
    handoff: null,
    fork: null
  }
}

type BubbleProps = {
  queue: readonly PopupEntry[]
  pickedId: string | null
  onPick(conversationId: string): void
  onOpenTarget(target: ActionableTarget): void
  onDismiss(entry: PopupEntry): void
}

const entryAt = (queue: readonly PopupEntry[], pickedId: string | null) => Math.max(0, queue.findIndex((each) => each.conversationId === pickedId))

// The queue is of every host; the request on show is answered on its own.
export function PetPermissionBubble(props: BubbleProps) {
  const entry = props.queue[entryAt(props.queue, props.pickedId)]
  return entry ? <ItemScope id={entry.conversationId}><PermissionCard {...props} /></ItemScope> : null
}

function PermissionCard({
  queue,
  pickedId,
  onPick,
  onOpenTarget,
  onDismiss
}: BubbleProps) {
  const host = useHostKey()
  const language = useLocale((s) => s.language)
  const conversations = useCore((s) => s.conversations)
  const tasks = useCore((s) => s.tasks)
  const error = useWindow((s) => s.error)
  const fontSize = usePreferences((s) => s.chatFontSize)

  const at = entryAt(queue, pickedId)
  const entry = queue[at]
  const conversation = entry ? conversations[entry.conversationId] : undefined
  const items = useWatchedChat(entry?.conversationId ?? null)

  const pending = useMemo(
    () => items.filter((item): item is RequestItem => (item.kind === 'approval' || item.kind === 'question') && item.resolution === null),
    [items, language]
  )
  const tools = useMemo(
    () => new Map(items.flatMap((item) => (item.kind === 'tool' ? [[item.id, item] as const] : []))),
    [items, language]
  )
  const state = useMemo(
    () => items.findLast((item): item is StateItem => item.kind === 'state') ?? null,
    [items, language]
  )
  const roots = useMemo(
    () => (conversation ? (conversation.projectPaths.length ? conversation.projectPaths : [conversation.workspacePath]) : []),
    [conversation, language]
  )
  const shorten = useMemo(() => pathShortener(roots), [roots, language])
  const surface = useMemo(
    () => (entry ? buildSurface(host, entry, conversation, tasks, onOpenTarget) : null),
    [entry, conversation, tasks, onOpenTarget, language, host]
  )

  useEffect(() => (error ? scheduleErrorToastDismiss(dismissError).cancel : undefined), [error])

  if (!entry || !conversation || !surface) return null

  const ownerTask = conversation.taskId ? tasks[conversation.taskId] : undefined
  const projectPath = conversation.projectPaths[0] ?? ownerTask?.repos[0]?.path ?? null
  const step = (by: number) => {
    const next = queue[(at + by + queue.length) % queue.length]
    if (next) onPick(next.conversationId)
  }

  return (
    <section
      key={entry.conversationId}
      className="chat-view pet-permission-card"
      data-pet-interactive
      data-font-size={fontSize}
      aria-label={t('Pet.permissionBubbleLabel')}
    >
      <header className="pet-permission-header">
        <span className="pet-permission-kind" role="img" aria-label={popupLabel(entry.request)} title={popupLabel(entry.request)}>
          {KIND_ICON[popupKind(entry.request)]}
        </span>
        <div className="pet-permission-meta">
          <div className="pet-permission-title-row">
            <span className="pet-permission-title" title={entry.title}>{entry.title}</span>
          </div>
          <div className="pet-permission-sub">
            <PetAgent conversation={conversation} />
            {projectPath && (
              <>
                <span aria-hidden="true">/</span>
                <span className="pet-permission-project" title={projectPath}>{projectName(host, projectPath)}</span>
              </>
            )}
            <RowHostMark />
          </div>
        </div>
        {queue.length > 1 && (
          <span className="request-popup-pager">
            <button type="button" className="request-popup-step" data-direction="previous" aria-label={t('ChatRequestCards.previous')} onClick={() => step(-1)}>
              <ChevronRightIcon />
            </button>
            <span className="request-popup-count">{at + 1} / {queue.length}</span>
            <button type="button" className="request-popup-step" aria-label={t('ChatRequestCards.next')} onClick={() => step(1)}>
              <ChevronRightIcon />
            </button>
          </span>
        )}
        <button
          type="button"
          className="request-popup-open"
          aria-label={t('Pet.permissionOpenInAntumi')}
          title={t('Pet.permissionOpenInAntumi')}
          onClick={() => onOpenTarget(entry.target)}
        >
          <PopInIcon />
        </button>
        <button
          type="button"
          className="request-popup-close"
          aria-label={t('Pet.permissionCollapse')}
          title={t('Pet.permissionCollapse')}
          onClick={() => onDismiss(entry)}
        >
          <CloseIcon />
        </button>
      </header>
      {error && <p className="request-popup-error" role="alert">{error}</p>}
      <div className="pet-permission-body">
        <ChatSurfaceContext.Provider value={surface}>
          <ChatPaths.Provider value={shorten}>
            <ChatRoots.Provider value={roots}>
              {pending.length > 0
                ? <PendingRequests conversation={conversation} pending={pending} tools={tools} modes={state?.permissionModes ?? []} escapeToSkip={false} autoFocus={false} />
                : <p className="request-popup-loading">{t('DashboardPanel.loading')}</p>}
            </ChatRoots.Provider>
          </ChatPaths.Provider>
        </ChatSurfaceContext.Provider>
      </div>
    </section>
  )
}

function PetAgent({ conversation }: { conversation: Conversation }) {
  const { label, icon } = useAgentIdentity(conversation)
  const { profile } = conversation
  const saved = useCore((s) => (profile ? s.agentProfiles[profile.id] : undefined))
  return <span className="pet-permission-agent">
    {profile ? <ProfileAvatar profile={profile} /> : <AgentIcon agent={conversation.agent} icon={icon} />}
    <span>{saved?.name ?? profile?.name ?? label}</span>
  </span>
}
