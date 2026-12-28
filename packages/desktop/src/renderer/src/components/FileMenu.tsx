import { t } from '../i18n'
import { useCallback, useState, type ReactNode } from 'react'
import type { ResolvedFile } from '@antumi/protocol'
import { canOpenFile, canRevealFile } from '../desktop-bridge'
import { browseResolvedFile, copyFileText, downloadWebFile, useWebDownloadSupported, FILE_MANAGER, openResolvedFile, revealResolvedFile, showResolvedFile, useOpensInBrowser } from '../file-actions'
import type { FileScope } from '../file-tabs'
import { fileQuoteText, quoteFileInChat, useFileQuoteTarget } from '../file-quotes'
import { ContextMenu, MenuItem, menuPoint, type MenuPoint } from './ContextMenu'
import { PluginCommandMenuItems } from './PluginCommandMenuItems'
import { ChatIcon, CopyIcon, DownloadIcon, ExternalIcon, GlobeIcon, FolderIcon, InspectorIcon } from './icons'
import { useHostKey } from '../core-store'

export function WebDownloadButton({ scope, path, inline = false }: { scope: FileScope; path: string; inline?: boolean }) {
  const host = useHostKey()
  const supported = useWebDownloadSupported()
  const [busy, setBusy] = useState(false)
  if (!supported) return null
  const label = busy ? t('BrowserDownloads.downloading') : t('FileMenu.downloadFile')
  return <button type="button" className={inline ? 'tool-button chat-file-download' : 'tool-button file-editor-browse'}
    aria-label={label} title={label + ' · ' + path} disabled={busy} aria-busy={busy}
    onClick={() => {
      setBusy(true)
      void downloadWebFile(host, scope, path).finally(() => setBusy(false))
    }}>{busy ? '…' : <DownloadIcon />}</button>
}

// `inPanel`: the menu is in the side panel's files already, where a click opens the file and
// offering to open it there again does nothing.
export function FileMenuItems({ scope, file, line = null, inPanel = false, onClose }: {
  scope: FileScope; file: ResolvedFile; line?: number | null; inPanel?: boolean; onClose(): void
}) {
  const host = useHostKey()
  const downloadable = useWebDownloadSupported()
  const conversationId = useFileQuoteTarget(scope)
  const browsable = useOpensInBrowser(file.path)
  const act = (action: () => void | Promise<void>) => { onClose(); void action() }
  return <>
    {inPanel && conversationId && <MenuItem label={t('FileQuotes.addFileToConversation')} icon={<ChatIcon />} onSelect={() => { onClose(); void quoteFileInChat(conversationId, fileQuoteText(file.path)) }} />}
    {!inPanel && <MenuItem label={t('FileMenu.openInSidebar')} icon={<InspectorIcon />} onSelect={() => act(() => showResolvedFile(host, scope, file, line))} />}
    {browsable && <MenuItem label={t('FileMenu.openInBrowser')} icon={<GlobeIcon />} onSelect={() => act(() => browseResolvedFile(host, file, conversationId))} />}
    {downloadable && file.kind === 'file' && <MenuItem label={t('FileMenu.downloadFile')} icon={<DownloadIcon />} onSelect={() => act(() => downloadWebFile(host, scope, file.path))} />}
    <MenuItem label={t('FileMenu.copyAbsolutePath')} icon={<CopyIcon />} onSelect={() => act(() => copyFileText(file.path))} />
    {file.relative !== null && <MenuItem label={t('FileMenu.copyProjectRelativePath')} icon={<CopyIcon />} onSelect={() => act(() => copyFileText(file.relative ?? file.path))} />}
    {canRevealFile(host) && <MenuItem label={t('FileMenu.showIn', { FILE_MANAGER: FILE_MANAGER() })} icon={<FolderIcon />} onSelect={() => act(() => revealResolvedFile(host, file))} />}
    {canOpenFile() && <MenuItem label={t('FileMenu.openWithSystemDefaultApp')} icon={<ExternalIcon />} onSelect={() => act(() => openResolvedFile(host, file))} />}
    <PluginCommandMenuItems place="file" target={{ kind: 'file', path: file.path }} onClose={onClose} />
  </>
}

export function FileMenu({ scope, file, inPanel = false, children }: { scope: FileScope; file: ResolvedFile; inPanel?: boolean; children: ReactNode }) {
  const [at, setAt] = useState<MenuPoint | null>(null)
  const close = useCallback(() => setAt(null), [])
  return <span className="file-menu-target" onKeyDown={(event) => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    event.stopPropagation()
    const box = event.currentTarget.getBoundingClientRect()
    setAt({ x: box.left + 12, y: box.bottom })
  }} onContextMenu={(event) => {
    event.preventDefault()
    event.stopPropagation()
    setAt(menuPoint(event))
  }}>
    {children}
    {at && <ContextMenu at={at} label={t('FileEditor.fileActions')} onClose={close}><FileMenuItems scope={scope} file={file} inPanel={inPanel} onClose={close} /></ContextMenu>}
  </span>
}
