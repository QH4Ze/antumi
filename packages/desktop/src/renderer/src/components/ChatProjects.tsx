import { t } from '../i18n'
import { useRef, useState } from 'react'
import { canAddConversationProject, checkEditAdditionalProjects, checkMoveConversationProject, checkSwitchBranch, MAX_TASK_REPOS, type Conversation, type ProjectChoice } from '@antumi/protocol'
import { useCore, useHostKey, usePerform } from '../core-store'
import { askConfirm } from '../confirm-dialog'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { reasonText } from '../labels'
import { ContextMenu, MenuSubmenu, type MenuPoint } from './ContextMenu'
import { CheckIcon, ChevronDownIcon } from './icons'
import { ProjectIcon } from './ProjectIcon'
import { parentDir, ProjectPicker, projectName, useProjectLocation } from './ProjectPicker'
import { availableProjects, plainProject, useRecentProjectChoices, useProjectDescriptions } from '../project-choices'
import { ProjectChoiceLabel, projectChoiceTitle } from './ProjectChoiceLabel'

// Why the additional projects cannot change right now, as the menu says it.
function blockerNote(conversation: Conversation, supported: boolean): string | null {
  if (!supported) return t('ChatProjects.thisCoreCannotChangeConversationProjectsYet')
  const blocker = checkEditAdditionalProjects(conversation)
  if (blocker === 'task-conversation') return t('ChatProjects.changeTaskProjectsInTaskDetails')
  return blocker ? reasonText(blocker, blocker) : null
}

// Why the primary project cannot be replaced right now, or null on a legacy core without the feature.
function primaryBlockerNote(conversation: Conversation, moveSupported: boolean, isWorktree: boolean): string | null {
  if (!moveSupported) return null
  if (isWorktree) return t('labels.worktreeConversation')
  if (conversation.delegation?.open) return t('ChatProjects.replaceWhenDelegationEnds')
  const blocker = checkMoveConversationProject(conversation)
  if (!blocker) return null
  if (blocker === 'task-conversation') return t('ChatProjects.changeTaskProjectsInTaskDetails')
  return reasonText(blocker, blocker)
}

function sameProjects(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((each) => b.includes(each))
}

function AddConversationProject({ conversation }: { conversation: Conversation }) {
  const host = useHostKey()
  const perform = usePerform()
  const supported = useCore((s) => s.rpc?.features.includes('conversation-add-project') ?? false)
  const [adding, setAdding] = useState(false)
  if (!supported || !canAddConversationProject(conversation)) return null
  const busy = conversation.starting || checkSwitchBranch(conversation) !== null || Boolean(conversation.delegation?.open)

  const add = async ([project]: string[]) => {
    if (!project) return
    if (!await askConfirm({
      message: t('ChatProjects.addProjectConfirmation', { project: projectName(host, project), path: conversation.workspacePath }),
      confirm: t('ProjectPicker.addProject')
    })) return
    setAdding(true)
    try {
      await perform((rpc) => rpc.call('conversations.addProject', { id: conversation.id, projectPath: project }))
    } finally {
      setAdding(false)
    }
  }
  return <>
    <ProjectPicker
      projects={[]}
      maxProjects={1}
      locked={adding || busy}
      dock={{ label: t('ChatProjects.addProject'), hint: busy ? t('ChatProjects.addProjectWhenIdle') : undefined }}
      onChange={(paths) => void add(paths)}
    />
    <span className="chat-dock-sep" aria-hidden="true" />
  </>
}

// The dock header's first chip: where the conversation works. A standalone conversation's primary
// can be replaced (moving via handoff); additional projects come and go from the menu, which restarts
// an idle agent on its session. Ticks wait for the menu to close, so picking several restarts once.
export function ChatProjects({ conversation }: { conversation: Conversation }) {
  const host = useHostKey()
  const perform = usePerform()
  const supported = useCore((s) => s.rpc?.features.includes('conversation-projects') ?? false)
  const moveSupported = useCore((s) => s.rpc?.features.includes('conversation-move-project') ?? false)
  const location = useProjectLocation()
  const button = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<MenuPoint | null>(null)
  const [primaryOpen, setPrimaryOpen] = useState(false)
  const recent = useRecentProjectChoices(at !== null)
  const [busy, setBusy] = useState(false)
  const [ticked, setTicked] = useState<readonly string[]>([])
  // Mirrors `ticked` while the menu is open; null once applied, so a second close event can't apply twice.
  const pending = useRef<readonly string[] | null>(null)
  const [primary, ...extras] = conversation.projectPaths
  const descriptions = useProjectDescriptions(conversation.projectPaths)
  if (!primary) return <AddConversationProject conversation={conversation} />
  const note = blockerNote(conversation, supported)
  const primaryNote = primaryBlockerNote(conversation, moveSupported, Boolean(descriptions[0]?.worktree))
  const canReplacePrimary = moveSupported && primaryNote === null
  const full = 1 + ticked.length >= MAX_TASK_REPOS
  const choices = [
    ...descriptions.slice(1),
    ...availableProjects(note ? [] : recent, conversation.projectPaths)
  ]
  const primaryChoices = canReplacePrimary
    ? availableProjects([...descriptions.slice(1), ...recent], [primary])
    : []
  const apply = async (next: readonly string[]) => {
    if (sameProjects(next, extras)) return
    setBusy(true)
    try {
      await perform((rpc) => rpc.call('conversations.setAdditionalProjects', { id: conversation.id, projectPaths: [...next] }))
    } finally {
      setBusy(false)
    }
  }
  const tick = (next: readonly string[]) => {
    pending.current = next
    setTicked(next)
  }
  // Takes what is ticked so far, and leaves it unapplied.
  const dismiss = () => {
    const next = pending.current
    pending.current = null
    setPrimaryOpen(false)
    setAt(null)
    return next
  }
  const close = () => {
    const next = dismiss()
    if (next) void apply(next)
  }
  const open = () => {
    const box = button.current?.getBoundingClientRect()
    if (!box) return
    setPrimaryOpen(false)
    tick(extras)
    setAt({ x: box.left, y: box.top })
  }
  // The dialog takes the focus, which closes the menu anyway; its pick joins the ticks in one apply.
  const browse = async () => {
    const base = dismiss() ?? extras
    const picked = await pickFolder(host, parentDir(primary))
    await apply(picked && !base.includes(picked) ? [...base, picked] : base)
  }
  // Asking closes the menu, so its ticks are taken first: kept after the move, or applied without one.
  const replacePrimary = async (target: string | null, ticks = dismiss() ?? extras) => {
    if (!target || target === primary || !await askConfirm({
      message: t('ChatProjects.replacePrimaryConfirm', { project: projectName(host, target) }),
      confirm: t('ChatProjects.replace')
    })) return apply(ticks)
    setBusy(true)
    try {
      const moved = await perform((rpc) => rpc.call('conversations.moveToProject', { id: conversation.id, projectPath: target }))
      const [current, ...kept] = moved?.projectPaths ?? []
      const next = ticks.filter((each) => each !== current)
      if (moved && !sameProjects(next, kept)) {
        await perform((rpc) => rpc.call('conversations.setAdditionalProjects', { id: conversation.id, projectPaths: next }))
      }
    } finally {
      setBusy(false)
    }
  }
  const browsePrimary = async () => {
    const ticks = dismiss() ?? extras
    await replacePrimary(await pickFolder(host, parentDir(primary)), ticks)
  }
  // The agent is given its directories at launch.
  const footer = note ?? (conversation.sessionId !== null ? t('ChatProjects.appliesWhenTheMenuClosesAgentRestartsIn') : null)
  const row = (choice: ProjectChoice, badge = false) => {
    const each = choice.path
    const on = ticked.includes(each)
    return (
      <button key={each} type="button" role="menuitemcheckbox" aria-checked={on}
        className="menu-item chat-projects-item" title={note ?? projectChoiceTitle(choice)}
        disabled={note !== null || busy || (!on && full)}
        onClick={() => tick(on ? ticked.filter((other) => other !== each) : [...ticked, each])}>
        <ProjectChoiceLabel choice={choice} location={location(each)} badge={badge} />
        {on && <span className="menu-check"><CheckIcon /></span>}
      </button>
    )
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className="chat-projects"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={t('ChatProjects.conversationProjects', { value1: conversation.projectPaths.map((path) => projectName(host, path)).join(t('labels.listSeparator')) })}
        title={[t('ChatProjects.primaryProject', { primary: primary }), ...extras].join('\n')}
        disabled={busy}
        onClick={() => (at ? close() : open())}
      >
        <ProjectIcon path={primary} />
        <span className="chat-projects-name">{projectName(host, primary)}</span>
        {extras.length > 0 && <span className="chat-projects-count">+{extras.length}</span>}
        <ChevronDownIcon />
      </button>
      <span className="chat-dock-sep" aria-hidden="true" />
      {at && (
        <ContextMenu at={at} above trigger={button.current} label={t('ChatProjects.conversationProjects_445')} onClose={close}>
          <div className="chat-picker-heading">
            {moveSupported ? t('ChatProjects.primaryProjectHeading') : t('ChatProjects.primaryProjectFixedAfterConversationStarts')}
          </div>
          {canReplacePrimary ? (
            <MenuSubmenu
              label={projectName(host, primary)}
              icon={<ProjectIcon path={primary} />}
              value={t('ChatProjects.replace')}
              disabled={busy}
              open={primaryOpen}
              onOpen={() => setPrimaryOpen(true)}
              onClose={() => setPrimaryOpen(false)}
            >
              {primaryChoices.map((choice) => (
                <button
                  key={choice.path}
                  type="button"
                  role="menuitem"
                  className="menu-item chat-projects-item"
                  title={projectChoiceTitle(choice)}
                  disabled={busy}
                  onClick={() => void replacePrimary(choice.path)}
                >
                  <ProjectChoiceLabel choice={choice} location={location(choice.path)} />
                </button>
              ))}
              {canPickFolder() && (
                <>
                  {primaryChoices.length > 0 && <div className="menu-separator" role="separator" />}
                  <button
                    type="button"
                    role="menuitem"
                    className="menu-item"
                    disabled={busy}
                    onClick={() => void browsePrimary()}
                  >
                    {t('ChatProjects.chooseFolder')}
                  </button>
                </>
              )}
              {primaryChoices.length === 0 && !canPickFolder() && <p className="menu-note">{t('ChatProjects.noRecentProjects')}</p>}
            </MenuSubmenu>
          ) : (
            <>
              <div className="menu-item chat-projects-item chat-projects-primary" title={[primary, primaryNote].filter(Boolean).join('\n')}>
                <ProjectChoiceLabel choice={descriptions[0] ?? plainProject(primary)} location={location(primary)} badge />
              </div>
              {primaryNote && primaryNote !== note && <p className="menu-note">{primaryNote}</p>}
            </>
          )}
          <div className="menu-separator" role="separator" />
          <div className="chat-picker-heading">{t('ChatProjects.additionalProjects')}</div>
          {choices.map((choice) => row(choice, true))}
          {note === null && canPickFolder() && (
            <>
              <div className="menu-separator" role="separator" />
              <button type="button" role="menuitem" className="menu-item" disabled={full || busy} onClick={() => void browse()}>{t('ChatProjects.chooseFolder')}</button>
            </>
          )}
          {note === null && choices.length === 0 && !canPickFolder() && <p className="menu-note">{t('ChatProjects.noRecentProjects')}</p>}
          {footer && <p className="menu-note">{footer}</p>}
        </ContextMenu>
      )}
    </>
  )
}
