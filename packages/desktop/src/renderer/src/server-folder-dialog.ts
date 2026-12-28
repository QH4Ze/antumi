import { create } from 'zustand'
import type { DirectoryEntry } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'

// Choosing a folder or file on the machine core runs on when that is not this one (a server over
// SSH, docs/REMOTE.md): the system's dialog only sees this computer, so the app lists the server's
// folders through core instead.

export type ServerFolderRequest = {
  // Whose folders are listed.
  host: HostKey
  title?: string
  // Where to begin, as core names it; the server's home when missing or gone.
  start?: string
  // Files of these extensions are chosen instead of a folder: ['zip'].
  files?: readonly string[]
}

type Asking = ServerFolderRequest & { answer(path: string | null): void }

export const useServerFolderDialog = create<{ asking: Asking | null }>()(() => ({ asking: null }))

// A second question while one is open declines the first.
export function askServerFolder(request: ServerFolderRequest): Promise<string | null> {
  useServerFolderDialog.getState().asking?.answer(null)
  return new Promise((resolve) => {
    const asking: Asking = {
      ...request,
      answer: (path) => {
        if (useServerFolderDialog.getState().asking === asking) useServerFolderDialog.setState({ asking: null })
        resolve(path)
      }
    }
    useServerFolderDialog.setState({ asking })
  })
}

// The folder above, in core's (POSIX) spelling; null at the root.
export function parentFolder(path: string): string | null {
  if (path === '/' || !path.startsWith('/')) return null
  const trimmed = path.replace(/\/+$/, '')
  const at = trimmed.lastIndexOf('/')
  return at <= 0 ? '/' : trimmed.slice(0, at)
}

// The folders from the root down to `path`, for the path bar: [['/', '/'], ['home', '/home'], …].
export function pathSteps(path: string): [name: string, path: string][] {
  const steps: [string, string][] = [['/', '/']]
  let at = ''
  for (const part of path.split('/').filter(Boolean)) {
    at = `${at}/${part}`
    steps.push([part, at])
  }
  return steps
}

export function choosable(name: string, files: readonly string[] | undefined): boolean {
  const lower = name.toLowerCase()
  return files?.some((extension) => lower.endsWith(`.${extension.toLowerCase()}`)) ?? false
}

export type ServerFolderState =
  | { status: 'loading'; path: string }
  | { status: 'ready'; path: string; entries: DirectoryEntry[]; truncated: boolean }
  | { status: 'disconnected'; path: string }
  | { status: 'error'; path: string; error: string }

export type ServerFolderListRpc = {
  call(method: 'files.list', params: { roots: string[]; path: string }): Promise<{ entries: DirectoryEntry[]; truncated: boolean }>
}

export type ServerFolderResolveRpc = {
  call(method: 'files.resolve', params: { roots: string[]; path: string }): Promise<{ path: string; kind: string } | null>
}

// Core lists any folder under these: the dialog is for the whole machine, not one project.
export const EVERYWHERE = ['/']

// Loads a directory on the target host, distinguishing disconnected, error, and ready states.
export async function loadServerFolder(
  rpc: ServerFolderListRpc | null,
  targetPath: string
): Promise<ServerFolderState> {
  if (!rpc) return { status: 'disconnected', path: targetPath }
  try {
    const found = await rpc.call('files.list', { roots: EVERYWHERE, path: targetPath })
    return { status: 'ready', path: targetPath, entries: found.entries, truncated: found.truncated }
  } catch (error) {
    return { status: 'error', path: targetPath, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function resolveServerStartFolder(
  rpc: ServerFolderResolveRpc | null,
  start?: string
): Promise<string | null> {
  if (!rpc) return null
  const resolved = start ? await rpc.call('files.resolve', { roots: EVERYWHERE, path: start }).catch(() => null) : null
  const home = resolved?.kind === 'directory' ? null : await rpc.call('files.resolve', { roots: EVERYWHERE, path: '~' }).catch(() => null)
  return resolved?.kind === 'directory' ? resolved.path : home?.path ?? '/'
}
