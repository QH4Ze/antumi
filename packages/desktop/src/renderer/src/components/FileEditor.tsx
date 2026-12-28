import { localized, t, tr } from '../i18n'
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import type { ResolvedFile } from '@antumi/protocol'
import { useCore, useHostKey } from '../core-store'
import { canOpenWith } from '../desktop-bridge'
import { browseResolvedFile, useOpensInBrowser } from '../file-actions'
import { isImagePath, isMarkdownPath } from '../file-links'
import { chosenFileViewer } from '../plugin-file-viewers'
import { fileQuoteText, quoteFileInChat, useFileQuoteTarget } from '../file-quotes'
import { closedFile, dropFileDraft, EMPTY_FILE_TABS, expandedFolders, fileScopeKey, openedFile, pickedViewer, revealedFile, revealedFolder, toggledFolder, updateFileTabs, useFileTabs, type FileScope, type FileTab, type FileViewerRef } from '../file-tabs'
import { previewsStartOnly, readFileText, showsPreview, type FileTextRead } from '../file-text'
import { formatBytes } from '../wire-entries'
import { MAX_FILE_TREE_WIDTH, MIN_FILE_TREE_WIDTH, setPreference, usePreferences } from '../preferences'
import { isShortcut, useShortcutLabel } from '../keyboard-shortcuts'
import { FileSource, type FileDisk, type FileSourceHandle } from './FileSource'
import { FileImage } from './FileImage'
import { FileTree } from './FileTree'
import { FileUnavailable } from './FileUnavailable'
import { FileViewer, useFileViewers, useFileViewersSupported } from './FileViewer'
import { OpenWithButton } from './OpenWithButton'
import { useFocusCount } from './Inspector'
import { ContextMenu, MenuItem, MenuRadioItem, MenuSubmenu, type MenuPoint } from './ContextMenu'
import { FileMenu, FileMenuItems } from './FileMenu'
import { Segmented } from './SettingsControls'
import { ChatIcon, CheckIcon, CloseIcon, FileChangesIcon, GlobeIcon, MoreIcon, RefreshIcon, SearchIcon, SidebarIcon } from './icons'
import { askConfirm } from '../confirm-dialog'
import { MarkdownThemePicker } from './MarkdownThemePicker'

const REASON: Record<Extract<FileTextRead, { kind: 'unavailable' }>['reason'], string> = localized(() => ({
  'not-found': t('FileEditor.fileDoesNotExistItMayHaveBeen'),
  'is-directory': t('FileEditor.thisIsADirectoryAndCannotBeOpened'),
  binary: t('FileEditor.thisFileIsNotUtf8TextAnd'),
  'too-large': t('FileEditor.thisFileExceeds2MibAndCannotBe'),
  'not-a-file': t('FileEditor.cannotReadFileCheckAccessPermissions'),
  changing: t('FileViewer.changing'),
  unreadable: t('FileEditor.cannotReadFileCheckAccessPermissions')
}))

// Why a file is only shown, or its Markdown not rendered whole.
function LargeFileNotice({ size, readOnly, markdown, preview, onPreview }: { size: number; readOnly: boolean; markdown: boolean; preview: boolean; onPreview(): void }) {
  const note = !markdown ? 'FileEditor.largeFile'
    : readOnly ? preview ? 'FileEditor.largeMarkdownStart' : 'FileEditor.largeMarkdown'
    : preview ? 'FileEditor.longMarkdownStart' : 'FileEditor.longMarkdown'
  return <div className="file-notice" data-tone="info" role="status">
    <span>{t(note, { size: formatBytes(size) })}</span>
    {markdown && !preview && <button type="button" className="link-button" onClick={onPreview}>{t('FileEditor.previewStart')}</button>}
  </div>
}

// What the panel around a file goes by: a plugin's viewer on screen, whether only the start of its
// Markdown is previewed, and whether it is too large to edit.
type Shown = { viewing: boolean; startOnly: boolean; readOnly: boolean }
const NOTHING_SHOWN: Shown = { viewing: false, startOnly: false, readOnly: false }

function FileContent({ scope, tab, wrap, writable, source, refresh, viewer, conversationId, onShown, onPreview }: {
  scope: FileScope; tab: FileTab; wrap: boolean; writable: boolean; source: RefObject<FileSourceHandle | null>; refresh: string
  // The plugin viewer for a file that is not text.
  viewer: FileViewerRef | null; conversationId: string | null; onShown(shown: Shown): void; onPreview(): void
}) {
  const rpc = useCore((state) => state.rpc)
  const [result, setResult] = useState<FileTextRead | null>(null)
  const [loading, setLoading] = useState(true)
  const [draftTruncatedSize, setDraftTruncatedSize] = useState<number | null>(null)
  const path = tab.file.path
  const viewable = useFileViewersSupported()
  const size = result?.kind === 'text' ? result.size : null
  const readOnly = result?.kind === 'text' && result.largeSize !== null
  const startOnly = result?.kind === 'text' && previewsStartOnly(path, result.text)
  const previewStartOnly = startOnly || draftTruncatedSize !== null
  const noticeSize = draftTruncatedSize ?? size
  const unsupported = result?.kind === 'unavailable' && (result.reason === 'binary' || result.reason === 'too-large')
  const viewing = viewer !== null && (unsupported || readOnly)
  const preview = showsPreview(tab, startOnly)
  // A viewer looks after its own file's changes; reading it as text again would tell nothing.
  const viewed = useRef(viewing)
  viewed.current = viewing
  const shown = useRef(result)
  shown.current = result
  const hasViewer = viewer !== null
  useEffect(() => {
    onShown({ viewing, startOnly, readOnly })
    return () => onShown(NOTHING_SHOWN)
  }, [viewing, startOnly, readOnly])
  useEffect(() => {
    if (!rpc || viewed.current) return
    let current = true
    setLoading(true)
    void readFileText(rpc, scope, path, { viewed: hasViewer, shown: shown.current, wanted: () => current }).catch(() => ({ kind: 'unavailable', reason: 'unreadable' } as const)).then((read) => {
      if (current && read) { setResult(read); setLoading(false) }
    })
    return () => { current = false }
  }, [rpc, fileScopeKey(scope), path, refresh, hasViewer])
  const disk = useMemo<FileDisk | null>(() => result?.kind === 'text' ? { text: result.text, mtimeMs: result.mtimeMs } : null, [result])
  return <div className="file-editor-content" data-file-path={path} aria-busy={loading}>
    {disk && !viewing
      ? <>
        {noticeSize !== null && (readOnly || previewStartOnly) && <LargeFileNotice size={noticeSize} readOnly={readOnly} markdown={previewStartOnly} preview={preview} onPreview={onPreview} />}
        <FileSource ref={source} scope={scope} tab={tab} disk={disk} wrap={wrap} writable={writable && !readOnly} startOnly={startOnly} preview={preview} onPreviewTruncated={setDraftTruncatedSize} />
      </>
      : result?.kind === 'unavailable' && preview && /\.svg$/i.test(path)
        ? <FileImage path={path} version={refresh} />
        : viewing ? <FileViewer key={`${viewer.plugin}/${viewer.viewer}`} scope={scope} file={tab.file} viewer={viewer} refresh={refresh} />
        : unsupported ? <FileUnavailable file={tab.file} offer={viewable} conversationId={conversationId}
          reason={result.reason === 'too-large' && result.size !== undefined ? t('FileEditor.tooLargeToShow', { size: formatBytes(result.size) }) : REASON[result.reason]} />
        : <p className="inspector-empty muted" role="status">{result?.kind === 'unavailable' ? REASON[result.reason] : t('FileEditor.readingFile')}</p>}
  </div>
}

// Where the file sits: its project, then its folders, the middle ones folded away when there are many.
function Breadcrumb({ file, onFolder }: { file: ResolvedFile; onFolder(folder: string): void }) {
  if (file.root === null || file.relative === null) return <div className="file-editor-crumbs mono" title={file.path}><span className="file-editor-crumb-current">{file.path}</span></div>
  const root = file.root
  const separator = file.path.charAt(root.length) || '/'
  const parts = file.relative.split(/[\\/]/)
  const folders = parts.slice(0, -1).map((name, index) => ({ name, path: [root, ...parts.slice(0, index + 1)].join(separator) }))
  const crumbs = [{ name: root.split(/[\\/]/).filter(Boolean).at(-1) ?? root, path: root }, ...folders]
  const shown = crumbs.length > 4 ? [crumbs[0], null, ...crumbs.slice(-2)] : crumbs
  return <nav className="file-editor-crumbs" aria-label={t('FileEditor.fileLocation')} title={file.path}>
    {shown.map((crumb, index) => <span key={crumb?.path ?? `gap-${index}`} className="file-editor-crumb">
      {crumb ? <button type="button" className="file-editor-crumb-button" onClick={() => onFolder(crumb.path)}>{crumb.name}</button> : <span className="muted">…</span>}
      <span className="muted" aria-hidden>/</span>
    </span>)}
    <span className="file-editor-crumb-current">{parts.at(-1)}</span>
  </nav>
}

function TreeResizer({ width, onWidth }: { width: number; onWidth(width: number): void }) {
  const [dragging, setDragging] = useState<number | null>(null)
  const clamp = (value: number) => Math.round(Math.min(MAX_FILE_TREE_WIDTH, Math.max(MIN_FILE_TREE_WIDTH, value)))
  return <div
    className="file-editor-resizer"
    role="separator"
    aria-orientation="vertical"
    aria-label={t('FileEditor.resizeFileTree')}
    aria-valuenow={width}
    aria-valuemin={MIN_FILE_TREE_WIDTH}
    aria-valuemax={MAX_FILE_TREE_WIDTH}
    tabIndex={0}
    data-dragging={dragging !== null || undefined}
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); setDragging(event.clientX - width) }}
    onPointerMove={(event) => { if (dragging !== null) onWidth(clamp(event.clientX - dragging)) }}
    onPointerUp={() => setDragging(null)}
    onPointerCancel={() => setDragging(null)}
    onKeyDown={(event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); onWidth(clamp(width + (event.key === 'ArrowLeft' ? -16 : 16))) }
    }}
  />
}

// The files panel's body: the folders' files on the left, the open ones on the right. Without
// core's file-editor it is the earlier preview: read-only, with no tree.
export function FileEditor({ scope, updatedAt, editor }: { scope: FileScope; updatedAt: number; editor: boolean }) {
  const host = useHostKey()
  const conversationId = useFileQuoteTarget(scope)
  const saveKey = useShortcutLabel('save-file')
  const findKey = useShortcutLabel('find-content')
  const key = fileScopeKey(scope)
  const { roots } = scope
  const state = useFileTabs((state) => state[key] ?? EMPTY_FILE_TABS)
  const treeWidth = usePreferences((preferences) => preferences.fileTreeWidth)
  const focus = useFocusCount()
  const source = useRef<FileSourceHandle>(null)
  const modeLabel = useId()
  const more = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const [refreshCount, setRefreshCount] = useState(0)
  const refresh = `${focus}:${updatedAt}:${refreshCount}`
  const active = state.tabs.find((tab) => tab.file.path === state.active)
  const markdown = active && isMarkdownPath(active.file.path)
  const svg = active && /\.svg$/i.test(active.file.path)
  const image = active && isImagePath(active.file.path)
  const viewers = useFileViewers(active && !svg ? active.file.path : null)
  const viewer = chosenFileViewer(viewers, active?.viewer)
  const [{ viewing, startOnly, readOnly }, setShown] = useState(NOTHING_SHOWN)
  const opensInBrowser = useOpensInBrowser(active?.file.path ?? '')
  const [pickingViewer, setPickingViewer] = useState(false)
  const text = active && (!image || svg) && !viewing
  const preview = Boolean((markdown || svg) && showsPreview(active, startOnly))
  const browsable = editor && roots.length > 0
  const tree = browsable && state.tree
  const expanded = expandedFolders(state, roots)

  useEffect(() => {
    if (editor && active) updateFileTabs(host, key, (state) => revealedFile(state, roots, active.file.path))
  }, [editor, key, active?.file.path, active?.reveal, roots.join('\0'), host])

  const close = async (tab: FileTab) => {
    if (tab.dirty && !await askConfirm({ message: t('FileEditor.hasUnsavedChangesCloseAndDiscardThem', { value1: tab.file.path.split(/[\\/]/).at(-1) }), confirm: t('ConfirmDialog.discardAndClose'), danger: true })) return
    updateFileTabs(host, key, (state) => closedFile(state, tab.file.path))
    dropFileDraft(host, key, tab.file.path)
  }
  const open = (file: ResolvedFile) => updateFileTabs(host, key, (state) => openedFile(state, file, null))
  const showFolder = (folder: string) => updateFileTabs(host, key, (state) => revealedFolder({ ...state, tree: true }, roots, folder))
  // With a tree to browse, the bar stays even with the tree folded away, so it can be opened again.
  if (!active && !browsable) return <p className="inspector-empty muted">{t('FileEditor.clickAFileInTheChatToPreview')}</p>

  const writable = editor && active?.file.root != null && Boolean(text) && !readOnly
  const name = (tab: FileTab) => tab.file.path.split(/[\\/]/).at(-1) ?? tab.file.path
  const setPreview = (preview: boolean) => updateFileTabs(host, key, (state) => ({ ...state, tabs: state.tabs.map((tab) => tab.file.path === active?.file.path ? { ...tab, preview, ...(startOnly ? { largePreview: preview } : {}) } : tab) }))
  return <div className="file-editor" onKeyDown={(event) => {
    if (isShortcut('save-file', event.nativeEvent)) { event.preventDefault(); if (!event.repeat) source.current?.save() }
    else if (preview && isShortcut('find-content', event.nativeEvent)) {
      event.preventDefault(); setPreview(false); requestAnimationFrame(() => source.current?.search())
    }
  }}>
    <div className="file-editor-bar">
      {browsable && <button type="button" className="tool-button" aria-label={state.tree ? t('FileEditor.collapseFileTree') : t('FileEditor.openFileTree')} aria-pressed={state.tree} title={state.tree ? t('FileEditor.collapseFileTree') : t('FileEditor.openFileTree')} onClick={() => updateFileTabs(host, key, (state) => ({ ...state, tree: !state.tree }))}><SidebarIcon /></button>}
      <div className="file-editor-tabs" role="tablist" aria-label={t('FileEditor.openFiles')}>
        {state.tabs.map((tab) => <div className="file-editor-tab" key={tab.file.path} data-active={tab.file.path === state.active || undefined} data-dirty={tab.dirty || undefined}>
          <FileMenu scope={scope} file={tab.file} inPanel>
            <button type="button" role="tab" aria-selected={tab.file.path === state.active} title={tab.dirty ? t('FileEditor.unsaved', { value1: tab.file.path }) : tab.file.path} onClick={() => updateFileTabs(host, key, (state) => ({ ...state, active: tab.file.path }))}>
              {name(tab)}
              {state.tabs.some((other) => other.file.path !== tab.file.path && name(other) === name(tab)) && <span className="muted"> · {tab.file.relative ?? tab.file.path}</span>}
            </button>
          </FileMenu>
          <button type="button" className="file-editor-tab-close" aria-label={t('FileEditor.closeFile', { value1: tab.file.path, unsaved: tab.dirty ? 'yes' : 'no' })} onClick={() => close(tab)}>
            <span className="file-editor-tab-dot" aria-hidden /><CloseIcon />
          </button>
        </div>)}
      </div>
      {active && canOpenWith() && <OpenWithButton file={active.file} />}
      {active && conversationId && <button type="button" className="tool-button" aria-label={t('FileQuotes.addFileToConversation')} title={t('FileQuotes.addFileToConversation')} onClick={() => void quoteFileInChat(conversationId, fileQuoteText(active.file.path))}><ChatIcon /></button>}
      {text && <button type="button" className="tool-button" aria-label={t('FileEditor.searchFileContents')} title={[t('FileEditor.searchFileContents'), findKey].filter(Boolean).join(' · ')} onClick={() => { setPreview(false); requestAnimationFrame(() => source.current?.search()) }}><SearchIcon /></button>}
      <button type="button" className="tool-button" ref={more} aria-label={t('FileEditor.moreActions')} aria-haspopup="menu" aria-expanded={menu !== null} onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect()
        setMenu((menu) => menu ? null : { x: bounds.right, y: bounds.bottom + 4 })
      }}><MoreIcon /></button>
      {menu && <ContextMenu at={menu} align="end" trigger={more.current} label={t('FileEditor.fileActions')} onClose={() => setMenu(null)}>
        {writable && active?.dirty && <MenuItem label={t('FileEditor.save')} icon={<CheckIcon />} hint={saveKey} onSelect={() => { setMenu(null); source.current?.save() }} />}
        {text && <MenuItem label={state.wrap ? t('FileEditor.disableWordWrap') : t('FileEditor.wordWrap')} icon={<span aria-hidden>↩</span>} onSelect={() => { setMenu(null); updateFileTabs(host, key, (state) => ({ ...state, wrap: !state.wrap })) }} />}
        {active && viewing && viewer && viewers.length > 1 && <MenuSubmenu label={t('FileEditor.openWith')} icon={<FileChangesIcon />} value={viewer.label} open={pickingViewer} onOpen={() => setPickingViewer(true)} onClose={() => setPickingViewer(false)}>
          {viewers.map((each) => <MenuRadioItem key={`${each.plugin}/${each.viewer}`} label={each.label} checked={each === viewer}
            onSelect={() => { setMenu(null); updateFileTabs(host, key, (state) => pickedViewer(state, active.file.path, each)) }} />)}
        </MenuSubmenu>}
        <MenuItem label={t('BrowserPanel.reload')} icon={<RefreshIcon />} onSelect={() => { setMenu(null); setRefreshCount((count) => count + 1) }} />
        {active && <><div className="menu-separator" role="separator" /><FileMenuItems scope={scope} file={active.file} inPanel onClose={() => setMenu(null)} /></>}
      </ContextMenu>}
    </div>
    <div className="file-editor-main">
      {tree && <>
        <div className="file-editor-tree" style={{ width: treeWidth }}>
          <FileTree scope={scope} roots={roots} expanded={expanded} active={active?.file.path ?? null} reveal={active?.reveal ?? 0} refresh={refresh}
            onToggle={(folder) => updateFileTabs(host, key, (state) => toggledFolder(state, roots, folder))} onOpen={open} />
        </div>
        <TreeResizer width={treeWidth} onWidth={(width) => setPreference('fileTreeWidth', width)} />
      </>}
      <div className="file-editor-pane">
        {active ? <>
          <div className="file-editor-location">
            <Breadcrumb file={active.file} onFolder={showFolder} />
            {markdown && preview && !viewing && <MarkdownThemePicker compact />}
            {opensInBrowser && <button type="button" className="tool-button file-editor-browse" aria-label={t('FileMenu.openInBrowser')} title={t('FileMenu.openInBrowser')} onClick={() => void browseResolvedFile(host, active.file, conversationId)}><GlobeIcon /></button>}
            {(markdown || svg) && !viewing && <div className="file-editor-mode">
              <span id={modeLabel} className="visually-hidden">{tr('FileEditor.viewMode', { value1: svg ? 'SVG' : 'Markdown' })}</span>
              <Segmented labelId={modeLabel} value={preview ? 'preview' : 'edit'} options={[{ value: 'edit', label: writable ? t('chatTools.edit') : t('FileEditor.source') }, { value: 'preview', label: t('chatTools.preview') }]} onChange={(mode) => setPreview(mode === 'preview')} />
            </div>}
          </div>
          {image && !svg ? <FileImage key={active.file.path} path={active.file.path} version={refresh} />
            : <FileContent key={active.file.path} scope={scope} tab={active} wrap={state.wrap} writable={writable} source={source} refresh={refresh} viewer={viewer} conversationId={conversationId} onShown={setShown} onPreview={() => setPreview(true)} />}
        </> : <p className="inspector-empty muted">{tree ? t('FileEditor.selectAFileOnTheLeft') : t('FileEditor.openTheFileTreeToSelectAFile')}</p>}
      </div>
    </div>
  </div>
}
