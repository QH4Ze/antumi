import { aboutAProject } from '../first-things'
import { useProjectWanted } from '../project-wanted'
import { askConfirm } from '../confirm-dialog'
import { selectAgain, selectionOf, type TextSelection } from '../field-selection'
import { SupportActions } from './ContactAuthor'
import { ProviderPicker } from './ProviderPicker'
import { useHostPreferences } from '../host-preferences'
import { t, tr } from '../i18n'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { AgentKind, IMAGE_MIME_TYPES, type RpcParams, type TaskImage } from '@antumi/protocol'
import { selectTask, useCore, useHostKey, usePerform } from '../core-store'
import { dismissError, closeNewTask, openNewTask, showError, useWindow } from '../window-store'
import { defaultAgent } from '../default-agent'
import { useNewAgentNames } from '../agent-identity'
import { useInstalledAgents } from '../installed-agents'
import { isShortcut, useShortcutLabel } from '../keyboard-shortcuts'
import { AgentQuotaHint, useRecommendation } from './AgentQuota'
import { DependencyPicker } from './DependencyPicker'
import { ProjectPicker, projectNames } from './ProjectPicker'
import { ImageStrip } from './ImageStrip'
import { ImageViewer } from './ImageViewer'
import { imageFilesOf, uploadImageFiles } from '../attachment-images'
import { CloseIcon, MaximizeIcon, MoreIcon, RestoreIcon } from './icons'
import { Popover } from './Popover'
import { ChatPicker } from './ChatPicker'
import { executorOptions, executorValue, pickedExecutor, useTaskProfiles } from './TaskExecutorPicker'
import { MarkdownEditor } from './MarkdownEditor'
import { SourceLink } from './SourceLink'
import { useOccludesBrowser } from '../browser-occlusion'
import { taskGitCheck, useGitMissing, useNonGitProjects } from '../git-requirement'
import { coreOf } from '../hosts'
import type { HostKey } from '../../../shared/backend-location'
import { executorThere, moveProjects, moveTaskImages, routeThere } from '../host-change'
import { hostName } from '../host-links'
import { agentLabel } from '../labels'
import { createdOn } from '../new-work-host'
import { inShort, useHostPlace } from '../host-place'
import { ChangedHint, ProjectsHint } from './ChangedHint'
import { HostPicker } from './HostPicker'
import { hostsReady } from '../host-ready'

function PaperclipIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m7.3 11.9 5.2-5.2a2.3 2.3 0 0 1 3.3 3.3l-6.6 6.6a4 4 0 0 1-5.7-5.7l6.7-6.7a1.7 1.7 0 0 1 2.4 2.4l-6.6 6.6" />
    </svg>
  )
}

export function NewTaskDialog() {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  const submitKey = useShortcutLabel('submit-form')
  useOccludesBrowser()
  const tasks = useCore((s) => s.tasks)
  const connected = useCore((s) => s.connection === 'connected')
  const error = useWindow((s) => s.error)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  // Selected in the details while they are what was last written in; null for the title.
  const inDetails = useRef<TextSelection | null>(null)
  const ids = useId()
  // Opened on a task already begun (the board's quick add), it goes on from there.
  const [draft] = useState(() => useWindow.getState().newTaskDraft)
  const sourceDraft = draft?.sourceDraft
  const proposal = sourceDraft?.draft.task
  const [title, setTitle] = useState(draft?.title ?? '')
  const [repos, setRepos] = useState<string[]>(() => [...(draft?.repos ?? [])])
  const [agent, setAgent] = useState<AgentKind | null>(() => (draft ? draft.agent : defaultAgent(host, tasks, coreOf(host).getState().conversations)))
  const providersSupported = useCore((state) => state.rpc?.features.includes('provider-selection-v2') ?? false)
  const defaults = useHostPreferences((state) => state.defaultProviders)
  const moved = draft?.moved
  const [providerOverrides, setProviderOverrides] = useState<Partial<Record<AgentKind, string | null>>>(() => moved && draft.agent ? { [draft.agent]: moved.provider } : {})
  const defaultProvider = agent ? defaults[agent] ?? null : null
  const draftProvider = proposal && agent === proposal.agent ? proposal.modelProvider ?? null : defaultProvider
  const providerOverride = agent ? providerOverrides[agent] : undefined
  const providerId = providerOverride === undefined ? draftProvider : providerOverride
  const installed = useInstalledAgents()
  const names = useNewAgentNames()
  const recommended = useRecommendation(installed)?.agent ?? null
  const squads = useCore((state) => state.squads)
  const providers = useCore((state) => state.modelProviders)
  const [squadId, setSquadId] = useState<string | null>(draft?.squadId ?? null)
  // A tracker's issue keeps to the agent its draft proposed; a saved agent is for the user's own tasks.
  const offered = useTaskProfiles()
  const profiles = sourceDraft ? [] : offered
  const [profileId, setProfileId] = useState<string | null>(sourceDraft ? null : draft?.profileId ?? null)
  const [dependsOn, setDependsOn] = useState<string[]>(() => proposal?.dependsOn?.filter((id) => tasks[id]) ?? [])
  const [details, setDetails] = useState(proposal?.details ?? draft?.details ?? '')
  // The details editor holds its own text; a new key starts it empty for the next task.
  const [detailsKey, setDetailsKey] = useState(0)
  const [images, setImages] = useState<TaskImage[]>(() => [...(moved?.images ?? [])])
  const [uploading, setUploading] = useState(0)
  const [viewing, setViewing] = useState<number | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [expanded, setExpanded] = useState(moved?.expanded ?? false)
  const [createMore, setCreateMore] = useState(moved?.createMore ?? false)
  // What the change of host is still told of, until each is touched.
  const [told, setTold] = useState({ projects: true, executor: true, provider: true, dependencies: true })
  const touch = (part: keyof typeof told) => setTold((current) => current[part] ? { ...current, [part]: false } : current)
  const [lastCreated, setLastCreated] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // State lags a render behind; the ref stops a double press from creating twice.
  const submitting = useRef(false)
  // Said before creating rather than refused after: a sole plain folder is worked in place, several must each be git.
  const gitCheck = taskGitCheck(repos, useGitMissing(), useNonGitProjects(repos))
  const gitNote = !gitCheck ? null
    : gitCheck.blocks ? t(gitCheck.shortfall === 'git-missing' ? 'gitRequirement.gitNotFound' : 'labels.everyDirectoryMustBeAGitRepositoryWhen')
      : t(gitCheck.shortfall === 'git-missing' ? 'gitRequirement.gitNotFoundWritesInPlace' : 'SquadLaunchDialog.thisProjectIsNotAGitRepositoryChanges')
  const canSubmit = title.trim() !== '' && connected && !busy && uploading === 0 && !gitCheck?.blocks

  // Images go up as soon as they are added; the task only names them on creation.
  const addImages = async (files: File[]) => {
    setUploading((count) => count + files.length)
    const added = await uploadImageFiles(host, files)
    setUploading((count) => count - files.length)
    setImages((current) => [...current, ...added.filter((image) => !current.some((each) => each.id === image.id))])
  }

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) {
      element.showModal()
    }
    // showModal focuses the first focusable element (the close button); React's
    // autoFocus never sets the attribute it would honor instead.
    if (moved?.selection?.field === 'details') element?.querySelector<HTMLElement>('.new-task-details .cm-content')?.focus()
    else titleInput.current?.focus()
    if (moved?.selection?.field === 'title') selectAgain(titleInput.current, moved.selection)
    dismissError()
    return () => element?.close()
  }, [])

  const close = async () => {
    if (busy) return
    const changed = sourceDraft
      ? title !== draft?.title || details !== (proposal?.details ?? draft?.details ?? '')
      : Boolean(title.trim() || details.trim() || dependsOn.length)
    if (changed || images.length || uploading) {
      const focused = document.activeElement
      const discard = await askConfirm({
        message: t('FileEditor.hasUnsavedChangesCloseAndDiscardThem', { value1: t('SettingsPage.newTask') }),
        confirm: t('ConfirmDialog.discardAndClose'), danger: true
      })
      if (!dialog.current) return
      if (!discard) {
        // Back to where the user was writing: the question took the focus with it.
        const inside = focused instanceof HTMLElement && focused !== dialog.current && dialog.current.contains(focused)
        const field = inside ? focused : titleInput.current
        field?.focus()
        return
      }
    }
    closeNewTask()
  }

  // Taken here, not from the dialog's own cancel: Chromium lets that be refused only so often, then
  // closes the dialog anyway, with the app still counting it open. On the window, after the menus
  // and panels inside, which prevent the key they close on.
  useEffect(() => {
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      // The backdrop of whichever modal is in front is what lies at the corner.
      if (!dialog.current || document.elementFromPoint(0, 0)?.closest('dialog') !== dialog.current) return
      event.preventDefault()
      if (!event.repeat) void close()
    }
    window.addEventListener('keydown', onEscape)
    return () => window.removeEventListener('keydown', onEscape)
  })

  // The task set to another host: what is chosen looked up there, the images put there.
  const setHost = async (next: HostKey) => {
    if (busy || sourceDraft || uploading > 0) return
    setBusy(true)
    try {
      await hostsReady(next)
      const [projects, movedImages] = await Promise.all([moveProjects(host, next, repos), moveTaskImages(host, next, images)])
      if (useWindow.getState().newTaskDraft !== draft || !useWindow.getState().newTaskOpen) return
      if (!movedImages) return showError(t('HostChoice.imagesNotMoved', { host: hostName(next) }))
      const there = coreOf(next).getState()
      const to = executorThere(host, next, { agent, squadId, profileId }, defaultAgent(next, there.tasks, there.conversations))
      const route = routeThere(host, next, { agent: to.agent, profile: null, provider: agent === to.agent ? providerId : null }, () => false, null)
      const providerShown = providersSupported && agent && !squadId && !profileId && agent === to.agent
      const inTitle = inDetails.current ? undefined : selectionOf(titleInput.current)
      openNewTask(next, {
        title, details, repos: projects.paths, agent: to.agent, squadId: to.squadId, profileId: to.profileId,
        moved: {
          images: movedImages, provider: route.provider, expanded, createMore,
          projects: projects.missing.length > 0 ? projectNames(host, projects.missing) : null,
          executor: to.was,
          providerWas: providerShown && route.changed ? coreOf(host).getState().modelProviders.find(({ id }) => id === providerId)?.name ?? '' : null,
          dependencies: dependsOn.length > 0,
          ...(inDetails.current ? { selection: { field: 'details', ...inDetails.current } } : inTitle ? { selection: { field: 'title', ...inTitle } } : {})
        }
      })
    } catch (failure) {
      showError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const { wanted, ask: askForProject } = useProjectWanted(repos.length === 0 && aboutAProject(`${title}\n${details}`))
  async function submit() {
    if (!canSubmit || submitting.current || askForProject()) {
      return
    }
    submitting.current = true
    setBusy(true)
    dismissError()
    const proposedModel = proposal && proposal.agent === agent && (proposal.modelProvider ?? null) === providerId
      ? { model: proposal.model, effort: proposal.effort }
      : {}
    const fields: RpcParams<'tasks.create'> = {
      title: title.trim(),
      details: details.trim() ? details : undefined,
      repos,
      dependsOn,
      agent,
      ...(squadId ? { squadId } : profileId ? { profileId } : providersSupported ? { launch: { ...proposedModel, modelProvider: providerId } } : {}),
      images: images.map(({ id, name }) => ({ id, name }))
    }
    const task = await perform((rpc) => sourceDraft
      ? rpc.call('sources.createTaskFromDraft', { id: sourceDraft.conversationId, draftId: sourceDraft.draft.id, task: fields })
      : rpc.call('tasks.create', fields)
    )
    submitting.current = false
    setBusy(false)
    if (!task) {
      return
    }
    createdOn(host)
    if (createMore) {
      // Keep repos and agent: a batch of tasks usually shares them.
      setTitle('')
      setDetails('')
      setDetailsKey((key) => key + 1)
      setDependsOn([])
      setImages([])
      setLastCreated(task.title)
      titleInput.current?.focus()
    } else {
      selectTask(task.id)
      closeNewTask()
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.repeat && isShortcut('submit-form', event.nativeEvent)) {
      event.preventDefault()
      void submit()
    }
  }

  // The dialog element itself is only hit on the backdrop; its content fills it.
  const onBackdrop = (event: MouseEvent) => {
    if (event.target === dialog.current) {
      void close()
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal new-task-dialog"
      data-expanded={expanded || undefined}
      aria-labelledby={`${ids}-heading`}
      closedby="none"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onClick={onBackdrop}
      onPaste={(event) => {
        const files = imageFilesOf(event.clipboardData)
        if (files.length > 0) {
          event.preventDefault()
          void addImages(files)
        }
      }}
      onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
      onDrop={(event) => {
        const files = imageFilesOf(event.dataTransfer)
        if (files.length > 0) {
          event.preventDefault()
          void addImages(files)
        }
      }}
    >
      <div className="modal-body new-task-body">
        <header className="new-task-header">
          <div className="new-task-breadcrumb">
            <span>Antumi</span>
            <span className="new-task-breadcrumb-separator" aria-hidden="true">›</span>
            <h2 id={`${ids}-heading`}>{t('NewTaskDialog.createdManually')}</h2>
            {sourceDraft && <SourceLink source={sourceDraft.source} />}
          </div>
          <div className="new-task-window-actions">
            <button type="button" className="icon-button" aria-label={expanded ? t('NewTaskDialog.restoreWindow') : t('NewTaskDialog.expandWindow')} onClick={() => setExpanded((value) => !value)}>
              {expanded ? <RestoreIcon /> : <MaximizeIcon />}
            </button>
            <button type="button" className="icon-button" aria-label={t('BackdropPicker.close')} onClick={() => void close()}>
              <CloseIcon />
            </button>
          </div>
        </header>

        <div className="new-task-editor">
          <input
            ref={titleInput}
            className="new-task-title"
            aria-label={t('NewTaskDialog.taskTitle')}
            value={title}
            onFocus={() => { inDetails.current = null }}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              // ⌘↵ is handled by the dialog; composing Enter only commits the IME input.
              if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && !e.repeat) {
                e.preventDefault()
                void submit()
              }
            }}
            placeholder={t('NewTaskDialog.taskTitle')}
            maxLength={200}
          />
          <MarkdownEditor
            key={detailsKey}
            className="new-task-details"
            value={details}
            onChange={setDetails}
            onSubmit={() => void submit()}
            selection={moved?.selection?.field === 'details' ? moved.selection : undefined}
            onSelection={(selection) => { inDetails.current = selection }}
            label={t('NewTaskDialog.taskDetails')}
            hint={t('NewTaskDialog.addDetailsMarkdownSupported')}
          />
        </div>

        {(images.length > 0 || uploading > 0) && (
          <div className="new-task-images">
            <ImageStrip
              images={images}
              uploading={uploading}
              onOpen={setViewing}
              onRemove={(id) => setImages((current) => current.filter((image) => image.id !== id))}
            />
          </div>
        )}

        <div className="new-task-properties">
          <HostPicker value={host} onChange={(next) => { if (next) void setHost(next) }} label={t('BackendLocation.title')} upOnly size="large" disabled={busy || uploading > 0 || Boolean(sourceDraft)} title={sourceDraft ? t('HostChoice.fixedByIssue', { host: hostName(host) }) : undefined} />
          <ProjectPicker
            projects={repos.map((repoPath) => ({ path: repoPath, worktreePath: null }))}
            onChange={(paths) => { touch('projects'); setRepos(paths) }}
            compact
            wanted={wanted}
          />
          {moved?.projects && told.projects && <ProjectsHint was={moved.projects} all={repos.length === 0} />}
          <span className="new-task-agent-chip">
            <ChatPicker
              label={t('NewTaskDialog.assignee')}
              value={executorValue({ agent, squadId, profileId })}
              placeholder={squadId ? t('NewTaskDialog.developmentSquad') : t('AgentPicker.chooseAgent')}
              options={executorOptions(installed, squads, squadId, names, recommended, profiles, profileId)}
              search={{ label: t('TaskExecutorPicker.search'), empty: t('TaskExecutorPicker.noMatches') }}
              size="large"
              placement="below"
              onChange={(value) => {
                const picked = pickedExecutor(value)
                touch('executor')
                touch('provider')
                setSquadId(picked.kind === 'squad' ? picked.id : null)
                setProfileId(picked.kind === 'profile' ? picked.id : null)
                if (picked.kind === 'squad') return
                // A saved agent's external agent is its own, and the task's with it.
                if (picked.kind === 'profile') return setAgent(profiles.find((each) => each.id === picked.id)?.agent ?? agent)
                const parsed = AgentKind.safeParse(picked.agent)
                setAgent(parsed.success ? parsed.data : null)
              }}
            />
          </span>
          {moved && moved.executor !== null && told.executor && <ChangedHint now={agent ? agentLabel(agent) : t('HostChoice.later')} was={moved.executor} />}
          {providersSupported && agent && !squadId && !profileId && <ProviderPicker agent={agent} value={providerId} remember={!sourceDraft} onChange={(provider) => {
            touch('provider')
            if (sourceDraft || moved) setProviderOverrides((known) => ({ ...known, [agent]: provider }))
          }} size="large" placement="below" />}
          {moved && moved.providerWas !== null && told.provider && agent && !squadId && !profileId && <ChangedHint now={providers.find(({ id }) => id === providerId)?.name ?? t('ProviderPicker.ownAccount', inShort(at))} was={moved.providerWas} />}
          <span className="menu-anchor">
            <button type="button" className="new-task-property-chip" aria-label={t('NewTaskDialog.moreOptions')} aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)}>
              <MoreIcon />
            </button>
            {moreOpen && (
              <Popover label={t('NewTaskDialog.moreTaskOptions')} onClose={() => setMoreOpen(false)}>
                <div className="new-task-more-content">
                  <span className="modal-label">{t('NewTaskDialog.dependencies')}</span>
                  <DependencyPicker taskId={null} dependsOn={dependsOn} onChange={(ids) => { touch('dependencies'); setDependsOn(ids) }} />
                  {agent && <AgentQuotaHint agent={agent} />}
                </div>
              </Popover>
            )}
          </span>
          {dependsOn.length > 0 && <span className="new-task-dependency-count">{tr('NewTaskDialog.dependencies_1266', { value1: dependsOn.length })}</span>}
          {moved?.dependencies && told.dependencies && <p className="task-launch-note" role="status">{t('HostChoice.dependenciesGone', { host: hostName(host) })}</p>}
          {gitNote && <p className="task-launch-note">{gitNote}</p>}
        </div>
        {viewing !== null && images.length > 0 && (
          <ImageViewer
            images={images}
            index={Math.min(viewing, images.length - 1)}
            onIndex={setViewing}
            onClose={() => setViewing(null)}
            onRename={(id, name) => setImages((current) => current.map((image) => (image.id === id ? { ...image, name } : image)))}
          />
        )}

        {/* The app's toast renders below the modal's top layer, so errors show here instead. */}
        {error && (
          <p className="modal-error" role="alert">
            {error}<SupportActions error={error} />
          </p>
        )}

        <footer className="modal-footer new-task-footer">
          <button type="button" className="new-task-attach" aria-label={t('ChatImages.addImages')} title={t('NewTaskDialog.addImagesOrPasteOrDragThemHere')} onClick={() => imageInput.current?.click()}>
            <PaperclipIcon />
          </button>
          <input
            ref={imageInput}
            type="file"
            hidden
            multiple
            accept={IMAGE_MIME_TYPES.join(',')}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])]
              event.target.value = ''
              if (files.length > 0) void addImages(files)
            }}
          />
          <span className="new-task-footer-spacer" />
          {!sourceDraft && <label className="switch">{tr('NewTaskDialog.createMore', { value1: <input type="checkbox" role="switch" checked={createMore} onChange={(e) => setCreateMore(e.target.checked)} />, value2: <span className="switch-track" aria-hidden="true" /> })}</label>}
          {createMore && lastCreated && <span className="muted modal-created">{tr('NewTaskDialog.created', { lastCreated: lastCreated })}</span>}
          <button type="button" className="button primary modal-submit" disabled={!canSubmit} onClick={() => void submit()}>{tr('NewTaskDialog.createTask', { value1: submitKey && <kbd>{submitKey}</kbd> })}</button>
        </footer>
      </div>
    </dialog>
  )
}
