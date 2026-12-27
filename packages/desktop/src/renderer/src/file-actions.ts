import { t } from './i18n'
import type { ResolvedFile } from '@antumi/protocol'
import { perform, showFilesPanel, useCore } from './core-store'
import { showError, useWindow } from './window-store'
import { canRevealFile, focusPanelWindow, openFile, revealFile, sendPanelCommand } from './desktop-bridge'
import { fileCandidates, type FileReference } from './file-links'
import { fileScopeKey, fileScopeParams, openedFile, revealedFolder, updateFileTabs, type FileScope } from './file-tabs'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// A chat's files: its conversation's folders, and the inspector beside it.
export type ChatFileScope = FileScope & { conversationId: string; inspector: 'task' | 'conversation' }
export const FILE_MANAGER = () => window.antumi?.platform === 'darwin' ? t('fileActions.finder') : window.antumi?.platform === 'win32' ? t('fileActions.fileExplorer') : t('fileActions.fileManager')

export function filePreviewSupported(host: HostKey): boolean {
  return coreOf(host).getState().rpc?.features.includes('file-preview') ?? false
}

export function useFilePreviewSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('file-preview') ?? false)
}

function wireScope(scope: FileScope): { conversationId: string | null; roots: string[] } {
  return { conversationId: scope.conversationId, roots: [...scope.roots] }
}

function filesAreOut(): boolean {
  return useWindow.getState().panelWindows.includes('files')
}

export function showResolvedFile(host: HostKey, scope: FileScope, file: ResolvedFile, line: number | null): void {
  if (filesAreOut()) {
    sendPanelCommand('files', { type: 'open-file', scope: wireScope(scope), file, line, host })
    focusPanelWindow('files')
    return
  }
  updateFileTabs(host, fileScopeKey(scope), (state) => openedFile(state, file, line))
  showFilesPanel(host, scope)
}

export function revealFilesFolder(host: HostKey, scope: FileScope, folder: string): void {
  if (filesAreOut()) {
    sendPanelCommand('files', { type: 'reveal-folder', scope: wireScope(scope), folder, host })
    focusPanelWindow('files')
    return
  }
  updateFileTabs(host, fileScopeKey(scope), (state) => revealedFolder({ ...state, tree: true }, scope.roots, folder))
  showFilesPanel(host, scope)
}

export async function resolveChatFile(host: HostKey, scope: FileScope, reference: FileReference): Promise<ResolvedFile | null> {
  return perform(host, async (rpc) => {
    const found = await rpc.call('files.resolve', { ...fileScopeParams(scope), path: reference.path })
    if (!found) showError(t('ChatMarkdown.fileNotFound', { value1: reference.path }))
    return found
  })
}

export async function showChatFile(host: HostKey, scope: FileScope, reference: FileReference): Promise<void> {
  if (filePreviewSupported(host)) {
    const found = await resolveChatFile(host, scope, reference)
    if (found) showResolvedFile(host, scope, found, reference.line)
  } else if (canRevealFile(host)) {
    if (await revealFile(host, fileCandidates(reference.path, scope.roots))) return
    const found = coreOf(host).getState().rpc?.features.includes('find-file')
      ? await perform(host, (rpc) => rpc.call('projects.findFile', { roots: [...scope.roots], path: reference.path })) : null
    if (found?.length && await revealFile(host, found)) return
    showError(t('ChatMarkdown.fileNotFound', { value1: reference.path }))
  }
}

export async function revealChatFile(host: HostKey, scope: FileScope, path: string): Promise<void> {
  const found = await resolveChatFile(host, scope, { path, line: null })
  if (found) await revealResolvedFile(host, found)
}

export async function revealResolvedFile(host: HostKey, file: ResolvedFile): Promise<void> {
  if (!await revealFile(host, [file.path])) showError(t('fileActions.cannotShowIn', { FILE_MANAGER: FILE_MANAGER(), value2: file.path }))
}

export async function openResolvedFile(host: HostKey, file: ResolvedFile): Promise<void> {
  const error = await openFile(host, file.path)
  if (error) showError(error)
}

export async function copyFileText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    showError(t('fileActions.copyFailedTryAgain'))
  }
}
