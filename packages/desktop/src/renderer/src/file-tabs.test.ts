import { afterEach, expect, it } from 'vitest'
import type { ResolvedFile } from '@antumi/protocol'
import { FilesSnapshot } from '../../shared/panel-window'
import { closedFile, EMPTY_FILE_TABS, expandedFolders, exportFileTabs, fileDraft, fileScopeKey, fileScopeParams, fileViewerState, forgetFileTabs, hasUnsavedFiles, importFileTabs, keepFileDraft, keptViewerState, markedDirty, openedFile, pickedViewer, registerFileDraft, revealedFile, revealedFolder, saveFileScroll, toggledFolder, updateFileTabs, useFileTabs } from './file-tabs'
import { TEST_HOST } from './test-host'

const file: ResolvedFile = { path: '/project/a.ts', root: '/project', relative: 'a.ts', kind: 'file' }
afterEach(() => importFileTabs(TEST_HOST, { tabs: {}, drafts: [] }))

it('deduplicates file tabs while honoring another request to reveal a line', () => {
  const first = openedFile(EMPTY_FILE_TABS, file, 10)
  const moved = { ...first, tabs: first.tabs.map((tab) => ({ ...tab, scrollTop: 300 })) }
  const again = openedFile(moved, file, 20)
  expect(again.tabs).toHaveLength(1)
  expect(again.tabs[0]).toMatchObject({ line: 20, reveal: 2, scrollTop: 300 })
})

it('selects a neighboring tab on close, the file tree still showing', () => {
  const next = { ...file, path: '/project/b.ts', relative: 'b.ts' }
  const both = openedFile(openedFile(EMPTY_FILE_TABS, file, null), next, null)
  const one = closedFile(both, next.path)
  expect(one.active).toBe(file.path)
  expect(closedFile(one, file.path)).toMatchObject({ tabs: [], active: null, tree: true })
})

it('keys open files by their folders, so chats on one checkout share them', () => {
  expect(fileScopeKey({ conversationId: 'a', roots: ['/wt/one'] })).toBe(fileScopeKey({ conversationId: 'b', roots: ['/wt/one'] }))
  expect(fileScopeKey({ conversationId: 'a', roots: ['/wt/one'] })).not.toBe(fileScopeKey({ conversationId: 'a', roots: ['/wt/two'] }))
  expect(fileScopeKey({ conversationId: 'a', roots: [] })).not.toBe(fileScopeKey({ conversationId: 'b', roots: [] }))
  expect(fileScopeParams({ conversationId: 'a', roots: ['/wt/one'] })).toEqual({ conversationId: 'a' })
  expect(fileScopeParams({ conversationId: null, roots: ['/wt/one'] })).toEqual({ roots: ['/wt/one'] })
})

it('isolates selections and scroll positions between conversations and cleans deleted ones', () => {
  for (const id of ['first', 'second']) updateFileTabs(TEST_HOST, id, (state) => openedFile(state, file, null))
  saveFileScroll(TEST_HOST, 'first', file.path, 100, 20)
  expect(useFileTabs.of(TEST_HOST).getState().first?.tabs[0]?.scrollTop).toBe(100)
  expect(useFileTabs.of(TEST_HOST).getState().second?.tabs[0]?.scrollTop).toBe(0)
  forgetFileTabs(TEST_HOST, 'first')
  expect(useFileTabs.of(TEST_HOST).getState().first).toBeUndefined()
  expect(useFileTabs.of(TEST_HOST).getState().second).toBeDefined()
})

it('marks a tab dirty and keeps it so when the file is opened again', () => {
  const dirty = markedDirty(openedFile(EMPTY_FILE_TABS, file, null), file.path, true)
  expect(dirty.tabs[0]?.dirty).toBe(true)
  expect(markedDirty(dirty, file.path, true)).toBe(dirty)
  expect(openedFile(dirty, file, 3).tabs[0]?.dirty).toBe(true)
})

it('remembers the Markdown view across tab switches and opens source for a requested line', () => {
  const document = { ...file, path: '/project/README.md', relative: 'README.md' }
  const opened = openedFile(EMPTY_FILE_TABS, document, null)
  expect(opened.tabs[0]?.preview).toBe(true)
  const preview = { ...opened, tabs: opened.tabs.map((tab) => ({ ...tab, scrollTop: 120, dirty: true })) }
  const switched = openedFile(preview, file, null)
  expect(switched.tabs.find((tab) => tab.file.path === document.path)).toMatchObject({ preview: true, dirty: true })
  expect(openedFile(switched, document, null).tabs[0]).toMatchObject({ preview: true, scrollTop: 120, dirty: true })
  expect(openedFile(switched, document, 20).tabs[0]).toMatchObject({ preview: false, line: 20, scrollTop: 120, dirty: true })
  expect(openedFile(EMPTY_FILE_TABS, document, 20).tabs[0]).toMatchObject({ preview: false, line: 20 })
  const source = { ...opened, tabs: opened.tabs.map((tab) => ({ ...tab, preview: false })) }
  expect(openedFile(source, document, null).tabs[0]?.preview).toBe(false)
})

it('opens SVG in preview, remembers a source choice, and honors source line navigation', () => {
  const svg = { ...file, path: '/project/icon.SVG', relative: 'icon.SVG' }
  const opened = openedFile(EMPTY_FILE_TABS, svg, null)
  expect(opened.tabs[0]?.preview).toBe(true)
  const source = { ...opened, tabs: opened.tabs.map((tab) => ({ ...tab, preview: false })) }
  expect(openedFile(source, svg, null).tabs[0]?.preview).toBe(false)
  expect(openedFile(opened, svg, 5).tabs[0]).toMatchObject({ preview: false, line: 5 })
})

it('moves open files and unsaved text with a snapshot', () => {
  updateFileTabs(TEST_HOST, 'scope', (state) => openedFile(state, file, 4))
  keepFileDraft(TEST_HOST, 'scope', file.path, { text: 'next', base: 'was', mtimeMs: 10 })
  const snapshot = exportFileTabs(TEST_HOST)
  useFileTabs.of(TEST_HOST).setState({}, true)
  importFileTabs(TEST_HOST, snapshot)
  expect(useFileTabs.of(TEST_HOST).getState().scope?.tabs[0]?.file.path).toBe(file.path)
  expect(useFileTabs.of(TEST_HOST).getState().scope?.tabs[0]?.line).toBe(4)
  const again = exportFileTabs(TEST_HOST)
  expect(again.drafts).toEqual([{ id: 'scope', path: file.path, text: 'next', base: 'was', mtimeMs: 10 }])
})

it('captures the live editor before it unmounts and preserves a multi-project scope', () => {
  const key = fileScopeKey({ conversationId: 'chat', roots: ['/one', '/two'] })
  updateFileTabs(TEST_HOST, key, (state) => openedFile(state, file, null))
  keepFileDraft(TEST_HOST, key, file.path, { text: 'old draft', base: 'disk', mtimeMs: 1 })
  let text = 'still mounted'
  const release = registerFileDraft(TEST_HOST, key, file.path, () => ({ text, base: 'disk', mtimeMs: 1 }))
  try {
    expect(exportFileTabs(TEST_HOST).drafts).toEqual([{ id: key, path: file.path, text, base: 'disk', mtimeMs: 1 }])
    text = 'latest keystroke'
    const snapshot = exportFileTabs(TEST_HOST)
    importFileTabs(TEST_HOST, { tabs: {}, drafts: [] })
    importFileTabs(TEST_HOST, snapshot)
    expect(fileDraft(TEST_HOST, key, file.path)?.text).toBe('latest keystroke')
  } finally { release() }
})

it('leaves the undo history out of what goes to another window', () => {
  keepFileDraft(TEST_HOST, 'scope', file.path, { text: 'next', base: 'was', mtimeMs: 10, history: { done: [] } })
  expect(exportFileTabs(TEST_HOST).drafts).toEqual([{ id: 'scope', path: file.path, text: 'next', base: 'was', mtimeMs: 10 }])
})

it('does not transfer a cached draft after the live editor saved or undid its edits', () => {
  keepFileDraft(TEST_HOST, 'scope', file.path, { text: 'stale', base: 'disk', mtimeMs: 1 })
  const release = registerFileDraft(TEST_HOST, 'scope', file.path, () => null)
  try { expect(exportFileTabs(TEST_HOST).drafts).toEqual([]) } finally { release() }
})

it('opens every project until a folder is folded, and reveals a file by opening its folders', () => {
  const roots = ['/project', '/other']
  expect(expandedFolders(EMPTY_FILE_TABS, roots)).toEqual(roots)
  const folded = toggledFolder(EMPTY_FILE_TABS, roots, '/project')
  expect(expandedFolders(folded, roots)).toEqual(['/other'])
  const revealed = revealedFile(folded, roots, '/project/src/deep/a.ts')
  expect(expandedFolders(revealed, roots)).toEqual(['/other', '/project', '/project/src', '/project/src/deep'])
  expect(revealedFile(revealed, roots, '/project/src/b.ts')).toBe(revealed)
  expect(revealedFile(folded, roots, '/elsewhere/a.ts')).toBe(folded)
  expect(revealedFile(folded, ['/project'], '/project-other/a.ts')).toBe(folded)
  expect(expandedFolders(revealedFolder(folded, roots, '/project'), roots)).toEqual(['/other', '/project'])
  expect(expandedFolders(revealedFile(EMPTY_FILE_TABS, ['C:\\repo'], 'C:\\repo\\src\\a.ts'), ['C:\\repo'])).toEqual(['C:\\repo', 'C:\\repo\\src'])
})

it('knows of unsaved edits in any conversation', () => {
  updateFileTabs(TEST_HOST, 'first', (state) => openedFile(state, file, null))
  expect(hasUnsavedFiles()).toBe(false)
  updateFileTabs(TEST_HOST, 'first', (state) => markedDirty(state, file.path, true))
  updateFileTabs(TEST_HOST, 'second', (state) => openedFile(state, file, null))
  expect(hasUnsavedFiles()).toBe(true)
})

it('keeps a viewer and what it remembers with the open file, across windows and until it closes', () => {
  const viewer = { plugin: 'demo.office', viewer: 'word' }
  updateFileTabs(TEST_HOST, 'scope', () => keptViewerState(pickedViewer(openedFile(EMPTY_FILE_TABS, file, null), file.path, viewer), file.path, viewer, { page: 3 }))
  updateFileTabs(TEST_HOST, 'scope', (state) => openedFile(state, file, null))
  importFileTabs(TEST_HOST, FilesSnapshot.parse({ ...exportFileTabs(TEST_HOST), filesFolders: null }))
  expect(useFileTabs.of(TEST_HOST).getState().scope?.tabs[0]?.viewer).toEqual(viewer)
  expect(fileViewerState(TEST_HOST, 'scope', file.path, viewer)).toEqual({ page: 3 })
  expect(fileViewerState(TEST_HOST, 'scope', file.path, { ...viewer, viewer: 'excel' })).toBeNull()
  updateFileTabs(TEST_HOST, 'scope', (state) => openedFile(closedFile(state, file.path), file, null))
  expect(fileViewerState(TEST_HOST, 'scope', file.path, viewer)).toBeNull()
})
