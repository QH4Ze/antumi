import { RowHostMark } from './HostMark'
import { SupportActions } from './ContactAuthor'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { RpcError, type GitProject, type NestedRepositories } from '@antumi/protocol'
import { t } from '../i18n'
import { selectConversation, selectTask, useCore, useHostKey } from '../core-store'
import { perHost } from '../hosts'
import { setGitLocation, setGitMaximized, toggleGitPanel, useWindow } from '../window-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { ChatPicker } from './ChatPicker'
import { GitRepository } from './GitRepository'
import { useFocusCount } from './Inspector'
import { GitIcon, CloseIcon, FolderIcon, MaximizeIcon, RefreshIcon, RestoreIcon } from './icons'
import { PanelWindowButton } from './PanelWindowButton'
import { dockThisPanel, hideThisPanel } from '../panel-window-page'
import { ProjectIcon } from './ProjectIcon'
import { useGitMissing } from '../git-requirement'
import { projectName } from './ProjectPicker'

// The last project each path read as, shown while it is read again: reopening the panel or switching
// back to a project should not blank it.
const openedOf = perHost(() => new Map<string, GitProject>())
// The repositories in each project folder that is in none itself.
const foldersOf = perHost(() => new Map<string, NestedRepositories>())

export function GitPanel({ windowed = false }: { windowed?: boolean }) {
  const host = useHostKey()
  const opened = openedOf(host)
  const folders = foldersOf(host)
  const rpc = useCore((s) => s.rpc)
  const location = useWindow((s) => s.gitLocation?.host === host ? s.gitLocation : null)
  const maximized = useWindow((s) => s.gitMaximized)
  const revision = useCore((s) => s.gitRevision)
  const tasks = useCore((s) => s.tasks)
  const conversations = useCore((s) => s.conversations)
  const lastProject = useHostPreferences((s) => s.gitLastProject)
  const folderRepositories = useHostPreferences((s) => s.gitFolderRepositories)
  const focus = useFocusCount()
  const [recent, setRecent] = useState<string[]>([])
  const [data, setData] = useState<{ path: string; project: GitProject } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A folder that is no repo, or no git at all, is a state to show, not a failure to retry.
  const [notGit, setNotGit] = useState(false)
  const gitMissing = useGitMissing()
  const [retry, setRetry] = useState(0)
  const [path, setPath] = useState('')
  const request = useRef(0)
  const selected = location?.project || lastProject || recent[0] || ''
  const nested = folders.get(selected)
  const remembered = folderRepositories[selected]
  const repository = nested ? (nested.repositories.find((entry) => entry.path === remembered) ?? nested.repositories[0])?.path ?? selected : selected
  const project = data?.path === repository ? data.project : opened.get(repository) ?? null
  // The folder itself stands for its repository's own checkout, until a worktree is picked.
  const workspace = nested && (!location || location.workspace === selected) ? project?.directory ?? repository : location?.workspace || selected
  useEffect(() => {
    let live = true
    void rpc?.call('projects.recent', {}).then((paths) => { if (live) setRecent(paths) }, () => {})
    return () => { live = false }
  }, [rpc, selected])
  useEffect(() => {
    const sequence = ++request.current
    setError(null)
    setNotGit(false)
    if (!selected || !rpc?.features.includes('git-projects')) return
    const settled = (path: string, project: GitProject) => {
      opened.set(path, project)
      setData({ path, project })
      setHostPreference(host, 'gitLastProject', selected)
    }
    const openNested = async () => {
      const found = await rpc.call('git.repositories', { path: selected })
      const first = found.repositories.find((entry) => entry.path === remembered) ?? found.repositories[0]
      const project = first ? await rpc.call('git.openProject', { path: first.path, folder: selected }) : null
      if (sequence !== request.current) return
      if (!first || !project) {
        folders.delete(selected)
        setNotGit(true)
        return
      }
      folders.set(selected, found)
      settled(first.path, project)
    }
    void rpc.call('git.openProject', { path: selected }).then((project) => {
      if (sequence !== request.current) return
      folders.delete(selected)
      settled(selected, project)
      const latest = useWindow.getState().gitLocation
      if ((!latest || latest.host !== host || (latest.project === selected && latest.workspace === selected)) && project.directory !== selected) setGitLocation(host, selected, project.directory)
    }, (failure: unknown) => {
      if (!(failure instanceof RpcError && failure.reason === 'repo-not-git')) throw failure
      if (sequence !== request.current) return
      if (!gitMissing && rpc.features.includes('git-nested-repositories')) return openNested()
      setNotGit(true)
    }).catch((failure: unknown) => {
      if (sequence === request.current) setError(failure instanceof Error ? failure.message : String(failure))
    })
    return () => { request.current++ }
  }, [rpc, selected, remembered, gitMissing, revision, focus, retry, opened, folders, host])
  const choose = (project: string) => { setGitLocation(host, project, project) }
  const chooseRepository = (path: string) => {
    setHostPreference(host, 'gitFolderRepositories', { ...folderRepositories, [selected]: path })
    choose(selected)
  }
  const browse = async () => {
    const folder = await pickFolder(host, selected || undefined)
    if (folder) choose(folder)
  }
  const submit = (event: FormEvent) => { event.preventDefault(); if (path.trim()) choose(path.trim()) }
  const entries = [...new Set([selected, ...recent].filter(Boolean))]
  const current = project?.workspaces.find((entry) => entry.path === workspace)
  const active = current && !current.missing ? current.path : undefined
  const owner = current?.taskId ? tasks[current.taskId] : undefined
  const chat = current?.conversationIds.map((id) => conversations[id]).find(Boolean)
  return <aside className="side-panel git-panel" aria-label="Git" data-maximized={maximized || undefined}>
    <header className="terminal-panel-header git-panel-header">
      <span className="git-panel-title"><GitIcon /> Git<RowHostMark /></span>
      <PanelWindowButton kind="git" windowed={windowed} />
      {!windowed && <button type="button" className="tool-button" aria-label={maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')} data-tooltip={maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')} onClick={() => setGitMaximized(!maximized)}>{maximized ? <RestoreIcon /> : <MaximizeIcon />}</button>}
      <button type="button" className="tool-button" aria-label={t('GitPage.close')} data-tooltip={t('GitPage.close')} onClick={windowed ? () => hideThisPanel(host) : toggleGitPanel}><CloseIcon /></button>
    </header>
    {/* Project and workspace on one line, read as a path: antumi / dev. */}
    <div className="git-project-bar git-page-projects">
      {entries.length > 0 && <ChatPicker label={t('GitPage.project')} value={selected} placeholder={t('GitPage.project')} placement="below"
        options={entries.map((path) => ({ value: path, label: projectName(host, path), description: path, icon: <ProjectIcon path={path} /> }))} onChange={choose} />}
      {nested && <>
        <span className="git-page-separator" aria-hidden="true">/</span>
        <ChatPicker label={t('GitPage.repository')} value={repository} placeholder={t('GitPage.repository')} placement="below"
          search={nested.repositories.length > 8 ? { label: t('GitPage.searchRepositories'), empty: t('GitPage.noMatchingRepositories') } : undefined}
          options={nested.repositories.map((entry) => ({ value: entry.path, label: entry.name, description: entry.path }))} onChange={chooseRepository} />
      </>}
      {project && <>
        <span className="git-page-separator" aria-hidden="true">/</span>
        <ChatPicker label={t('GitPage.workspace')} value={active ?? ''} placeholder={t('GitPage.workspace')} placement="below"
          options={project.workspaces.map((entry) => ({ value: entry.path, label: `${entry.branch ?? t('GitInspector.detachedHead')}${entry.taskId ? ` · ${tasks[entry.taskId]?.title ?? t('GitInspector.task')}` : ''}`, description: `${entry.path}${entry.missing ? ` · ${t('GitPage.missing')}` : ''}${entry.planning ? ` · ${t('GitPage.readOnly')}` : ''}${entry.locked ? ` · ${t('GitPage.locked')}` : ''}`, disabled: entry.missing }))}
          onChange={(path) => setGitLocation(host, selected, path)} />
        {owner && <button className="button ghost" onClick={() => { selectTask(owner.id); if (windowed) dockThisPanel(host) }}>{t('SourceInboxView.openTask')}</button>}
        {!owner && chat && <button className="button ghost" onClick={() => { selectConversation(chat.id); if (windowed) dockThisPanel(host) }}>{t('WorktreeManager.openConversation')}</button>}
      </>}
      <span className="git-page-actions">
        {canPickFolder() ? <button className="button" onClick={() => void browse()}><FolderIcon />{t('GitPage.openProject')}</button>
          : <form className="git-path-form" onSubmit={submit}><input className="input mono" aria-label={t('ProjectPicker.projectPath')} placeholder={t('ProjectPicker.absoluteProjectPathEGIdeaprojectsApp')} value={path} onChange={(event) => setPath(event.target.value)} /><button className="button" disabled={!path.trim()}>{t('GitPage.openProject')}</button></form>}
        <button className="tool-button" aria-label={t('GitPage.refresh')} disabled={!selected} onClick={() => setRetry((value) => value + 1)}><RefreshIcon /></button>
      </span>
    </div>
    {nested?.truncated && <p className="git-message muted">{t('GitPage.repositoriesTruncated')}</p>}
    {project && !active && <p className="git-message" role="alert">{t('GitPage.workspaceGone')}</p>}
    {error && <p className="git-message" role="alert">{error}<SupportActions error={error} /> <button className="button" onClick={() => setRetry((value) => value + 1)}>{t('ChatContextMenu.retry')}</button></p>}
    {!rpc?.features.includes('git-projects') ? <p className="inspector-empty muted">{t('GitPage.unsupported')}</p>
      : !selected ? <div className="git-page-empty"><GitIcon /><strong>{t('GitPage.emptyTitle')}</strong><p>{t('GitPage.emptyDescription')}</p></div>
        : notGit ? <p className="git-message muted">{t(gitMissing ? 'gitRequirement.gitNotFound' : 'GitInspector.thisProjectIsNotInAGitRepository')}</p>
        : !project && !error ? <p className="git-message muted">{t('GitInspector.loadingProject')}</p>
          : active && !error && <div className="git-manager"><GitRepository key={active} target={{ kind: 'project', project: active }} refresh={retry} /></div>}
  </aside>
}
