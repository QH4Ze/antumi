import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { BrowserHostEndpoint, readJsonIfExists, type BrowserHostEndpoint as Endpoint } from '@antumi/protocol/node'

// Core looks again this often for the host file where its folder cannot be watched.
const POLL_MS = 2_000

// Where the desktop app's browser host listens, as the app wrote it; null with no app running.
// A file that does not parse is treated as none: an app of another version wrote it.
export async function readBrowserHostEndpoint(file: string): Promise<Endpoint | null> {
  const parsed = BrowserHostEndpoint.safeParse(await readJsonIfExists(file).catch(() => undefined))
  return parsed.success ? parsed.data : null
}

// Says when the host file may have changed: the app came up, or went. Coarse on purpose; the
// caller reads the file and decides. Polls only where the folder cannot be watched.
export function watchBrowserHostFile(file: string, changed: () => void): () => void {
  let watcher: FSWatcher | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  const startPolling = () => {
    if (poll) return
    poll = setInterval(changed, POLL_MS)
    poll.unref()
  }
  try {
    watcher = watch(path.dirname(file), { persistent: false }, (_event, name) => {
      if (!name || name === path.basename(file)) changed()
    })
    watcher.on('error', () => {
      watcher?.close()
      watcher = null
      startPolling()
    })
  } catch {
    // The directory is not there yet, or cannot be watched: polling covers it.
    startPolling()
  }
  return () => {
    watcher?.close()
    if (poll) clearInterval(poll)
  }
}
