import { ProviderPicker } from './ProviderPicker'
import { useHostPreferences } from '../host-preferences'
import { t, tr } from '../i18n'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AgentKind } from '@antumi/protocol'
import { useCore, useHostKey, usePerform } from '../core-store'
import { openNewTask } from '../window-store'
import { isShortcut, useShortcutLabel } from '../keyboard-shortcuts'
import { defaultAgent } from '../default-agent'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { useNewAgentNames } from '../agent-identity'
import { useInstalledAgents } from '../installed-agents'
import { latestProjects } from '../task-board'
import { ChatPicker } from './ChatPicker'
import { FolderIcon } from './icons'
import { parentDir, projectName, projectNames } from './ProjectPicker'
import { executorOptions, executorValue, pickedExecutor, useTaskProfiles } from './TaskExecutorPicker'
import { create } from 'zustand'
import { coreOf, hostKeys } from '../hosts'
import { executorThere, moveProjects } from '../host-change'
import { agentLabel } from '../labels'
import { createdOn } from '../new-work-host'
import { ChangedHint, ProjectsHint } from './ChangedHint'
import { HostPicker } from './HostPicker'
import { hostsReady } from '../host-ready'
import type { HostKey } from '../../../shared/backend-location'
import { createPerHostStore } from '../per-host-store'
import { selectAgain, selectionOf, type TextSelection } from '../field-selection'

// What is being written, kept while the board is away so a half-written title is still there.
// Projects and agent are null until the first open, which takes them from the latest task; after
// that they stay as picked, since a batch of tasks usually shares them; opened with nothing written,
// the project the board is filtered by takes their place, or the new task would not show there.
// moved: what the host it was set to does not have, by name, until touched. selection: in the title it
// was set to that host with, for the field there.
type QuickAdd = { moved: { projects: string | null; executor: string | null }; open: boolean; title: string; selection: TextSelection | null; repos: readonly string[] | null; agent: AgentKind | null | undefined; squadId: string | null; profileId: string | null }
const NOTHING_MOVED: QuickAdd['moved'] = { projects: null, executor: null }
const useQuickAdd = createPerHostStore<QuickAdd>(() => ({ moved: NOTHING_MOVED, open: false, title: '', selection: null, repos: null, agent: undefined, squadId: null, profileId: null }))

// The host picked in the field, for as long as the board would start a task on the same other one.
const usePickedHost = create<{ instead: HostKey | null; host: HostKey | null }>()(() => ({ instead: null, host: null }))
export function useQuickAddHost(wanted: HostKey): HostKey {
  const picked = usePickedHost((s) => s.instead === wanted ? s.host : null)
  return picked !== null && hostKeys().includes(picked) ? picked : wanted
}

// The field set to another host: what is chosen is looked up there. The title waiting there, if any,
// comes back here in its place.
async function moveQuickAdd(from: HostKey, to: HostKey, instead: HostKey, selected: () => TextSelection | undefined): Promise<void> {
  await hostsReady(to)
  const { repos, title } = useQuickAdd.of(from).getState()
  const projects = await moveProjects(from, to, repos ?? [])
  const { agent, squadId, profileId, title: now, open } = useQuickAdd.of(from).getState()
  if (!open) return
  const there = coreOf(to).getState()
  const executor = executorThere(from, to, { agent: agent ?? null, squadId, profileId }, defaultAgent(to, there.tasks, there.conversations))
  const waiting = useQuickAdd.of(to).getState().title
  useQuickAdd.of(to).setState({
    open: true, title: now || title, selection: selected() ?? null, repos: projects.paths, agent: executor.agent, squadId: executor.squadId, profileId: executor.profileId,
    moved: { projects: projects.missing.length > 0 ? projectNames(from, projects.missing) : null, executor: executor.was }
  })
  useQuickAdd.of(from).setState({ open: false, title: waiting })
  usePickedHost.setState({ instead, host: to })
}

// project: the one the board is filtered by, where this host has it.
export function openQuickAdd(host: HostKey, project: string | null = null): void {
  const { tasks, conversations } = coreOf(host).getState()
  useQuickAdd.of(host).setState((s) => ({
    open: true,
    ...(project && !s.open && !s.title ? { repos: [project], moved: { ...s.moved, projects: null } } : { repos: s.repos ?? latestProjects(Object.values(tasks)) }),
    agent: s.agent === undefined ? defaultAgent(host, tasks, conversations) : s.agent
  }))
}

// Writing a task down at the top of the pending column: Enter creates it and leaves the field for
// the next, Shift+Enter carries it into the full dialog, Esc or a click elsewhere folds it away.
export function TaskQuickAdd({ onCreated, instead, project }: { onCreated: (id: string) => void; instead?: HostKey; project?: string | null }) {
  const host = useHostKey()
  const perform = usePerform()
  const quickAddKey = useShortcutLabel('quick-add-task')
  const submitKey = useShortcutLabel('quick-add-submit')
  const expandKey = useShortcutLabel('quick-add-expand')
  const { open, title, repos, agent, squadId, profileId, moved } = useQuickAdd()
  const providersSupported = useCore((state) => state.rpc?.features.includes('provider-selection-v2') ?? false)
  const defaults = useHostPreferences((state) => state.defaultProviders)
  const providerId = agent ? defaults[agent] ?? null : null
  const connected = useCore((s) => s.connection === 'connected')
  const editor = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [busy, setBusy] = useState(false)
  const fold = useCallback(() => useQuickAdd.of(host).setState({ open: false }), [host])

  // A click outside folds it, but not one in a menu it opened, which is portaled elsewhere.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && !editor.current?.contains(event.target) && !event.target.closest('[role="menu"]')) fold()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open, fold])

  // The title grows with what is written rather than scrolling inside one line.
  useLayoutEffect(() => {
    const element = input.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [title, open])

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    const { selection } = useQuickAdd.of(host).getState()
    if (!selection) return
    selectAgain(input.current, selection)
    useQuickAdd.of(host).setState({ selection: null })
  }, [open, host])

  if (!open) {
    return (
      <button type="button" className="task-quick-add-row" onClick={() => openQuickAdd(host, project)}>{tr('TaskQuickAdd.writeATask', { value1: quickAddKey && <kbd>{quickAddKey}</kbd> })}</button>
    )
  }

  const draft = { title: title.trim(), repos: repos ?? [], agent: agent ?? null, squadId, profileId }
  const createTask = async () => {
    if (!draft.title || busy || !connected) return
    setBusy(true)
    // Free the field before waiting: the next keystroke belongs to the next task.
    const slot = useQuickAdd.of(host)
    slot.setState({ title: '' })
    const task = await perform((rpc) => rpc.call('tasks.create', { title: draft.title, repos: [...draft.repos], agent: draft.agent, ...(draft.squadId ? { squadId: draft.squadId } : draft.profileId ? { profileId: draft.profileId } : providersSupported ? { launch: { modelProvider: providerId } } : {}) }))
    setBusy(false)
    if (!task) {
      // Nothing typed is lost: it goes back in front of what was begun since, or with its own projects.
      slot.setState((s) => s.title.trim() ? { title: `${draft.title} ${s.title.trim()}` } : { title: draft.title, repos: draft.repos })
      return
    }
    createdOn(host)
    onCreated(task.id)
  }

  return (
    <div ref={editor} className="task-quick-add" aria-busy={busy}>
      <textarea
        ref={input}
        className="task-quick-add-title"
        rows={1}
        aria-label={t('TaskQuickAdd.newTaskTitle')}
        placeholder={t('TaskQuickAdd.whatNeedsDoingOneSentenceIsEnough')}
        value={title}
        maxLength={200}
        onChange={(event) => useQuickAdd.of(host).setState({ title: event.target.value.replace(/\n/g, ' ') })}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.repeat) {
            // Held down, it would write line breaks into the field it has just emptied.
            if (isShortcut('quick-add-submit', event.nativeEvent)) event.preventDefault()
          } else if (isShortcut('quick-add-expand', event.nativeEvent)) {
            event.preventDefault()
            useQuickAdd.of(host).setState({ open: false, title: '', moved: NOTHING_MOVED })
            const told = moved.projects !== null || moved.executor !== null
            openNewTask(host, told ? { ...draft, moved: { images: [], provider: providerId, expanded: false, createMore: false, ...moved, providerWas: null, dependencies: false } } : draft)
          } else if (isShortcut('quick-add-submit', event.nativeEvent)) {
            event.preventDefault()
            void createTask()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            fold()
          }
        }}
      />
      <div className="task-quick-add-picks">
        <HostPicker value={host} onChange={(next) => { if (next) void moveQuickAdd(host, next, instead ?? host, () => selectionOf(input.current)) }} label={t('BackendLocation.title')} upOnly disabled={busy} />
        <ProjectPick repos={draft.repos} />
        {moved.projects && <ProjectsHint was={moved.projects} all={draft.repos.length === 0} />}
        <ExecutorPick agent={draft.agent} squadId={squadId} profileId={profileId} />
        {moved.executor !== null && <ChangedHint now={draft.agent ? agentLabel(draft.agent) : t('HostChoice.later')} was={moved.executor} />}
        {providersSupported && agent && !squadId && !profileId && <ProviderPicker agent={agent} value={providerId} onChange={() => {}} placement="below" />}
      </div>
      <div className="task-quick-add-hint">
        {submitKey && <span>{tr('TaskQuickAdd.create', { value1: <kbd>{submitKey}</kbd> })}</span>}
        {expandKey && <span>{tr('TaskQuickAdd.moreOptions', { value1: <kbd>{expandKey}</kbd> })}</span>}
        <span>{tr('TaskQuickAdd.collapse', { value1: <kbd>Esc</kbd> })}</span>
      </div>
    </div>
  )
}

// One project for the new task, from those used lately; several, or none, in the full dialog too.
// What it has now stays a choice, even several at once, as the latest task may have left it.
function ProjectPick({ repos }: { repos: readonly string[] }) {
  const host = useHostKey()
  const perform = usePerform()
  const [recent, setRecent] = useState<readonly string[]>([])
  useEffect(() => {
    void perform((rpc) => rpc.call('projects.recent', {})).then((found) => setRecent(found ?? []))
  }, [perform])
  const current = repos.join('\n')
  const browse = async () => {
    const picked = await pickFolder(host, repos[0] ? parentDir(repos[0]) : undefined)
    if (picked) useQuickAdd.of(host).setState((s) => ({ repos: [picked], moved: { ...s.moved, projects: null } }))
  }
  const folder = <FolderIcon />
  const singles = [...new Set([...repos, ...recent])]
  return (
    <ChatPicker
      label={t('TaskQuickAdd.projectsForNewTask')}
      value={current}
      placeholder={t('TaskQuickAdd.chooseProject')}
      placement="below"
      options={[
        ...(repos.length > 1 ? [{ value: current, label: projectNames(host, repos), description: repos.join(t('labels.listSeparator')), icon: folder }] : []),
        ...singles.map((each) => ({ value: each, label: projectName(host, each), description: each, icon: folder })),
        { value: '', label: t('TaskQuickAdd.noProjectChooseLater'), icon: folder }
      ]}
      onChange={(value) => useQuickAdd.of(host).setState((s) => ({ repos: value ? value.split('\n') : [], moved: { ...s.moved, projects: null } }))}
      footer={canPickFolder() ? (close) => (
        <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); void browse() }}>{t('ChatProjects.chooseFolder')}</button>
      ) : undefined}
    />
  )
}

function ExecutorPick({ agent, squadId, profileId }: { agent: AgentKind | null; squadId: string | null; profileId: string | null }) {
  const host = useHostKey()
  const installed = useInstalledAgents()
  const names = useNewAgentNames()
  const squads = useCore((s) => s.squads)
  const profiles = useTaskProfiles()
  const choices = agent && !installed.includes(agent) ? [...installed, agent] : installed
  return (
    <ChatPicker
      label={t('NewTaskDialog.assignee')}
      value={executorValue({ agent, squadId, profileId })}
      placeholder={squadId ? t('NewTaskDialog.developmentSquad') : t('AgentPicker.chooseAgent')}
      placement="below"
      options={executorOptions(choices, squads, squadId, names, null, profiles, profileId)}
      search={{ label: t('TaskExecutorPicker.search'), empty: t('TaskExecutorPicker.noMatches') }}
      onChange={(value) => {
        const picked = pickedExecutor(value)
        useQuickAdd.of(host).setState((s) => ({ moved: { ...s.moved, executor: null } }))
        if (picked.kind === 'squad') useQuickAdd.of(host).setState({ squadId: picked.id, profileId: null })
        // A saved agent's external agent is its own, and the task's with it.
        else if (picked.kind === 'profile') useQuickAdd.of(host).setState({ squadId: null, profileId: picked.id, agent: profiles.find((each) => each.id === picked.id)?.agent ?? agent })
        else useQuickAdd.of(host).setState({ squadId: null, profileId: null, agent: choices.find((each) => each === picked.agent) ?? null })
      }}
    />
  )
}
