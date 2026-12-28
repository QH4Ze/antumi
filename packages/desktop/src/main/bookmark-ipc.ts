import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron'
import { findBookmarkSources, htmlBookmarks, readBookmarkSource, type BookmarkPlaces } from './browser/bookmark-import'
import { defaultBrowserHomepage } from './browser/browser-homepage'
import type { NativeKey } from './native-text'

// Bookmarks and default homepage IPC handlers extracted from main/index.ts to keep the entry lean.
export function registerBookmarkIpc(uiText: (key: NativeKey) => string): void {
  const bookmarkPlaces = (): BookmarkPlaces => ({ platform: process.platform, home: homedir(), env: process.env })
  ipcMain.handle('antumi:browser-homepage', async () => {
    try { return await defaultBrowserHomepage(app.getApplicationNameForProtocol('https://'), bookmarkPlaces()) } catch { return null }
  })
  ipcMain.handle('antumi:bookmark-sources', () => findBookmarkSources(bookmarkPlaces()))
  ipcMain.handle('antumi:bookmark-read', (_event, id: unknown) => (typeof id === 'string' ? readBookmarkSource(id, bookmarkPlaces()) : []))
  ipcMain.handle('antumi:bookmark-pick-html', async (event) => {
    const options: OpenDialogOptions = {
      title: uiText('Native.chooseExportedBookmarks'),
      properties: ['openFile'],
      filters: [{ name: uiText('Native.bookmarksPage'), extensions: ['html', 'htm'] }]
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    const file = result.canceled ? null : result.filePaths[0]
    if (!file) return null
    const info = await stat(file)
    if (info.size > 64 * 1024 * 1024) return []
    return htmlBookmarks(await readFile(file, 'utf8'))
  })
}
