import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { CoreEndpoint } from '@antumi/protocol'
import type { BackendAccess, HostKey } from '../shared/backend-location'
import type { NativeRuleTrashResult } from '../shared/native-rule-trash'
import type { BackendSessions } from './backend-sessions'
import type { BackendFileRead } from './linux-backend/backend-elsewhere'
import { trashNativeRuleFile } from './native-rule-trash'
import type { NativeArgs, NativeKey } from './native-text'
import type { InstalledApp } from './open-with'
import { mayRunWhenOpened } from './runnable-files'
import { putWebFiles } from './web-files'

// What a window asks of one host's backend and its files. It names the host first, and one the app is
// not connected to is refused before anything is read or opened: a path is only ever tried on the machine it is
// of. Each is behind an IPC channel of its own (index.ts).

// Which hosts the app is connected to (AppBackend), and their sessions.
export type Hosts = {
  readonly sessions: BackendSessions
  // The host a window named, or null where the app is not connected to it.
  connected(host: unknown): HostKey | null
  // The same, once that host is no longer on its way.
  settled(host: unknown): Promise<HostKey | null>
}

export type HostCallsParts = {
  text: <K extends NativeKey>(key: K, ...values: NativeArgs<K>) => string
  shell: {
    showItemInFolder(path: string): void
    openPath(path: string): Promise<string>
    openExternal(url: string): Promise<void>
    trashItem(path: string): Promise<void>
  }
  // This machine's home and temporary folder.
  home: string
  temp: string
  // The open-with apps installed on this machine, and one opening a file.
  apps(): Promise<InstalledApp[]>
  openWith(app: InstalledApp, file: string): Promise<void>
  // Asks the user whether to open here a file of another machine's that may run.
  confirmOpen(file: string, host: HostKey): Promise<boolean>
}

// A file or folder of this machine picked in a dialog: what it is called where the backend runs, or
// why that machine cannot reach it. Null when none was picked, or the host was refused.
export type Picked = { path: string } | { local: string; unreachable: string } | null
export type PutAnswer = { path: string } | { error: string }

const execFileAsync = promisify(execFile)
const SERVER_COPY_MAX_BYTES = 100 * 1024 * 1024

function normalizedExt(name: string): string {
  return extname(name.replace(/[. ]+$/, '')).toLowerCase()
}

function isExecutableFile(mode: number, platform: NodeJS.Platform): boolean {
  return platform !== 'win32' && (mode & 0o170000) === 0o100000 && (mode & 0o111) !== 0
}

// Marks temporary copies fetched from a remote server with OS origin metadata (Windows MOTW /
// macOS quarantine) so SmartScreen, Protected View, and Gatekeeper treat them as untrusted.
async function markRemoteCopy(filePath: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform === 'win32') {
    await writeFile(`${filePath}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {})
    return
  }
  if (platform === 'darwin') {
    await execFileAsync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', '0083;00000000;Antumi;', filePath]).catch(() => {})
  }
}

export class HostCalls {
  constructor(private readonly hosts: Hosts, private readonly parts: HostCallsParts) {}

  private get sessions(): BackendSessions {
    return this.hosts.sessions
  }

  // restore: whether a core that went away may be started again for it.
  async coreEndpoint(named: unknown, restore: boolean): Promise<CoreEndpoint | null> {
    const host = await this.hosts.settled(named)
    if (!host) return null
    if (restore) this.sessions.restoreCore(host)
    return this.sessions.endpoint(host)
  }

  async access(named: unknown): Promise<BackendAccess | null> {
    const host = await this.hosts.settled(named)
    return host && this.sessions.access(host)
  }

  // A file or folder dropped on the window, put where the backend runs for core to read there: its
  // path there, or what went wrong. Refused where core reads this machine's files itself.
  async putDropped(named: unknown, local: unknown): Promise<PutAnswer> {
    const host = await this.hosts.settled(named)
    if (!host) return { error: this.parts.text('Native.couldNotPut', { detail: String(named) }) }
    if (typeof local !== 'string' || !isAbsolute(local)) return { error: this.parts.text('Native.invalidFilePath') }
    const files = this.sessions.files(host)
    if (!files) return { error: this.parts.text('Native.readsFilesItself') }
    const done = await files.put(local, 'drops')
    if (done.kind === 'ok') return { path: done.path }
    if (done.kind === 'too-large') return { error: this.parts.text('Native.tooLargeToPut') }
    return { error: this.parts.text('Native.couldNotPut', { detail: done.detail }) }
  }

  // This app's interface files for a backend elsewhere to serve to browsers: their path there, what
  // went wrong, or null where the backend has its own.
  async putWebFiles(named: unknown, folder: string): Promise<PutAnswer | null> {
    const host = await this.hosts.settled(named)
    const done = host && await putWebFiles(this.sessions, host, folder)
    if (!done) return null
    if (done.kind === 'ok') return { path: done.path }
    return { error: done.kind === 'too-large' ? this.parts.text('Native.tooLargeToPut') : this.parts.text('Native.couldNotPut', { detail: done.detail }) }
  }

  // A file dropped on the window, as the host's core reads it. Answers at once, as the drop's handler must.
  backendPath(named: unknown, path: unknown): string | null {
    const host = this.hosts.connected(named)
    return host && typeof path === 'string' ? this.sessions.toBackendPath(host, path) : null
  }

  // Where a dialog choosing a folder for a host opens: the place the renderer named, as core does, else
  // the host's own; the system's choice when undefined.
  async folderStart(named: unknown, path: unknown): Promise<string | undefined> {
    const host = await this.hosts.settled(named)
    if (!host) return undefined
    return (typeof path === 'string' ? this.sessions.fromBackendPath(host, path) : null) ?? this.sessions.dialogStart(host)
  }

  // Something of this machine that `choose` asks for, picked for a host. One a backend in WSL cannot
  // reach (another distro's, a network share), or any on this machine for a backend with no path to
  // them (a server), is said so rather than handed over as a path that leads nowhere.
  async pick(named: unknown, choose: () => Promise<string | undefined>): Promise<Picked> {
    const host = await this.hosts.settled(named)
    const local = host ? await choose() : undefined
    if (!host || !local) return null
    const path = this.sessions.toBackendPath(host, local)
    if (path) return { path }
    return { local, unreachable: this.parts.text(this.sessions.files(host) ? 'Native.otherMachineCannotReach' : 'Native.wslCannotReach') }
  }

  // A path the renderer named, which is core's, as this machine opens it. `~` is core's home: a
  // backend in WSL has put the distro's there already, one on this machine has this machine's.
  private hereOf(host: HostKey, path: string): string | null {
    const here = this.sessions.fromBackendPath(host, path)
    return here !== null && (here === '~' || /^~[\\/]/.test(here)) ? join(this.parts.home, here.slice(1)) : here
  }

  // Shows a file a reply names in the system's file manager: the first of the paths the renderer
  // resolved it to that exists. Showing never opens or runs it, so a path an agent wrote cannot start
  // anything.
  async revealFile(named: unknown, candidates: unknown): Promise<string | null> {
    const host = await this.hosts.settled(named)
    // Files this machine has no path to are in no file manager here.
    if (!host || !Array.isArray(candidates) || this.sessions.files(host)) return null
    for (const candidate of candidates.slice(0, 20)) {
      if (typeof candidate !== 'string') continue
      const path = this.hereOf(host, candidate)
      if (!path || !isAbsolute(path)) continue
      try {
        await stat(path)
      } catch {
        continue
      }
      this.parts.shell.showItemInFolder(path)
      return path
    }
    return null
  }

  // Opens a file with the system's default app: '' when it did, else why not.
  // Local executables, scripts, macro documents, and macOS bundles are revealed in the file manager
  // rather than executed directly via shell.openPath.
  async openFile(named: unknown, path: unknown): Promise<string> {
    const host = await this.hosts.settled(named)
    if (!host || typeof path !== 'string') return this.parts.text('Native.invalidFilePath')
    const files = this.sessions.files(host)
    if (files) return this.openCopy(host, path, files.read(path, SERVER_COPY_MAX_BYTES)).catch(() => this.parts.text('Native.cannotOpenFile', { file: path }))
    const file = this.sessions.fromBackendPath(host, path)
    if (!file || !isAbsolute(file) || file.includes('\0')) return this.parts.text('Native.invalidFilePath')
    try {
      const info = await stat(file)
      if (!info.isFile() && !info.isDirectory()) return this.parts.text('Native.fileCannotBeOpened')
      const name = basename(file)
      const runnable = info.isFile()
        ? (mayRunWhenOpened(name, process.platform) || isExecutableFile(info.mode, process.platform))
        : (normalizedExt(name) !== '' && mayRunWhenOpened(name, process.platform))
      if (runnable) {
        this.parts.shell.showItemInFolder(file)
        return ''
      }
      return await this.parts.shell.openPath(file)
    } catch {
      return this.parts.text('Native.cannotOpenFile', { file })
    }
  }

  // A file of a backend this machine has no path to, opened here: a copy in this machine's temporary
  // folder, as VS Code's remote windows open one, so the default app shows it. Changes stay here. The
  // folder is the host's: one path on two servers is two files. Its name, and so the app that opens it,
  // comes from the path the user chose, never from the server; a link to another type of file is refused.
  // The copy is written non-executable with OS origin metadata (MOTW / quarantine), and runnable types
  // still require explicit confirmation before a copy is written.
  private async openCopy(host: HostKey, path: string, read: Promise<BackendFileRead>): Promise<string> {
    const found = await read
    if (found.kind === 'not-a-file') return this.parts.text('Native.serverFolderCannotOpen')
    if (found.kind === 'too-large') return this.parts.text('Native.serverFileTooLarge')
    if (found.kind !== 'file') return this.parts.text('Native.cannotOpenFile', { file: path })
    const displayName = basename(path)
    if (!displayName || displayName === '.' || displayName === '..' || /[. ]$/.test(displayName)) {
      return this.parts.text('Native.invalidFilePath')
    }
    if (normalizedExt(displayName) !== normalizedExt(basename(found.real))) return this.parts.text('Native.serverFileOtherType', { file: path, real: found.real })
    if (mayRunWhenOpened(displayName, process.platform) && !await this.parts.confirmOpen(displayName, host)) return ''
    const folder = join(this.parts.temp, 'antumi-server-files', createHash('sha256').update(JSON.stringify([host, path])).digest('hex').slice(0, 16))
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const copy = join(folder, displayName)
    await writeFile(copy, found.bytes, { mode: 0o600 })
    await markRemoteCopy(copy)
    return this.parts.shell.openPath(copy)
  }

  // The apps here that open the host's files. Where this machine has no path to them, only those that
  // reach them there themselves.
  async openWithApps(named: unknown): Promise<InstalledApp[]> {
    const host = await this.hosts.settled(named)
    if (!host) return []
    const files = this.sessions.files(host)
    return (await this.parts.apps()).filter((entry) => files?.editors.includes(entry.id) ?? true)
  }

  // A file opened in one of those apps, named by its id: the renderer never names what runs.
  async openWith(named: unknown, path: unknown, id: unknown): Promise<string> {
    const host = await this.hosts.settled(named)
    if (!host || typeof path !== 'string') return this.parts.text('Native.invalidFilePath')
    // Where this machine has no path to the file, only an editor that reaches it itself, by its URL.
    const files = this.sessions.files(host)
    if (files) {
      if (!path.startsWith('/') || path.includes('\0')) return this.parts.text('Native.invalidFilePath')
      const url = typeof id === 'string' ? files.editorUrl(id, path, (await files.isDirectory(path)) === false) : null
      if (!url) return this.parts.text('Native.appCannotOpenServerFiles')
      try {
        await this.parts.shell.openExternal(url)
        return ''
      } catch {
        return this.parts.text('Native.cannotOpenOnServer', { file: path })
      }
    }
    const file = this.sessions.fromBackendPath(host, path)
    if (!file || !isAbsolute(file) || file.includes('\0')) return this.parts.text('Native.invalidFilePath')
    const chosen = (await this.parts.apps()).find((entry) => entry.id === id)
    if (!chosen) return this.parts.text('Native.appNotFound')
    try {
      await this.parts.openWith(chosen, file)
      return ''
    } catch {
      return this.parts.text('Native.cannotOpenWith', { app: chosen.name, file })
    }
  }

  // Moves a core-verified native agent rule file to this machine's trash; the host's core says which
  // files those are, and only this machine's own may be trashed here.
  async trashNativeRuleFile(named: unknown, request: unknown): Promise<NativeRuleTrashResult> {
    const host = await this.hosts.settled(named)
    return trashNativeRuleFile(request, {
      isLocalBackend: () => host !== null && this.sessions.access(host)?.where === null,
      getCoreEndpoint: async () => host && this.sessions.endpoint(host),
      trashItem: (path) => this.parts.shell.trashItem(path)
    })
  }
}
