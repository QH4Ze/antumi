import { useEffect, useMemo, useRef, useState } from 'react'
import type { ResolvedFile } from '@antumi/protocol'
import { useCore } from '../core-store'
import { FileFeed, type FileProblem } from '../file-feed'
import { fileScopeKey, fileScopeParams, fileViewerState, keptViewerState, updateFileTabs, type FileScope, type FileViewerRef } from '../file-tabs'
import { localized, t, useLocale } from '../i18n'
import { fileExtension, fileName, fileViewersFor, type FileViewerOption } from '../plugin-file-viewers'
import { FileUnavailable } from './FileUnavailable'
import { PluginPageView, type FramedFile } from './PluginPageView'

const PROBLEM: Record<FileProblem, string> = localized(() => ({
  'not-found': t('FileEditor.fileDoesNotExistItMayHaveBeen'),
  'is-directory': t('FileEditor.thisIsADirectoryAndCannotBeOpened'),
  'not-a-file': t('FileEditor.cannotReadFileCheckAccessPermissions'),
  unreadable: t('FileEditor.cannotReadFileCheckAccessPermissions'),
  'too-large': t('FileViewer.tooLarge'),
  changing: t('FileViewer.changing')
}))

// Core lists viewers, serves their files and reads the bytes they show.
export function useFileViewersSupported(): boolean {
  return useCore((state) => Boolean(state.rpc?.features.includes('plugin-file-viewers') && state.rpc.features.includes('file-bytes')))
}

const NONE: FileViewerOption[] = []
export function useFileViewers(path: string | null): readonly FileViewerOption[] {
  const supported = useFileViewersSupported()
  const plugins = useCore((state) => state.plugins)
  const language = useLocale((state) => state.language)
  return useMemo(() => supported && path !== null ? fileViewersFor(plugins, path, language) : NONE, [supported, plugins, path, language])
}

// A file drawn by a plugin's viewer. The frame stays through every change of the file, hidden while
// the file cannot be shown, and what it keeps with setState goes with the file's tab.
export function FileViewer({ scope, file: opened, viewer, refresh }: { scope: FileScope; file: ResolvedFile; viewer: FileViewerRef; refresh: string }) {
  const rpc = useCore((state) => state.rpc)
  const [problem, setProblem] = useState<FileProblem | null>(null)
  const key = fileScopeKey(scope)
  const path = opened.path
  // The same folders may come from another conversation meanwhile.
  const where = useRef(scope)
  where.current = scope
  const feed = useMemo(() => rpc && new FileFeed(
    { name: fileName(path), extension: fileExtension(path) },
    (offset, length) => rpc.call('files.readBytes', { ...fileScopeParams(where.current), path, offset, length }),
    setProblem
  ), [rpc, path])
  const file = useMemo<FramedFile | null>(() => feed && {
    attach: (post) => feed.attach(post),
    state: () => fileViewerState(key, path, viewer),
    keep: (state) => updateFileTabs(key, (tabs) => keptViewerState(tabs, path, viewer, state))
  }, [feed, key, path, viewer.plugin, viewer.viewer])
  useEffect(() => { void feed?.refresh() }, [feed, refresh])
  return <>
    {file && <PluginPageView plugin={viewer.plugin} page={viewer.viewer} file={file} visible={problem === null} />}
    {problem !== null && <FileUnavailable file={opened} reason={PROBLEM[problem]} />}
  </>
}
