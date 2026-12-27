import { watch } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { Simctl } from './ios-xcode'

// serve-sim goes on serving the last picture of a simulator shut down elsewhere. The simulator's own
// folder tells: its record is written again as the state changes, and simctl then says to what.

const SETTLE_MS = 300

const folderOf = (udid: string) => path.join(homedir(), 'Library/Developer/CoreSimulator/Devices', udid)

export function onShutDown(udid: string, simctl: Pick<Simctl, 'stateOf'>, ended: () => void, folder = folderOf(udid)): () => void {
  let timer: NodeJS.Timeout | null = null
  let stopped = false
  const look = async () => {
    // Shutting down counts: nothing of it comes any more.
    const state = await simctl.stateOf(udid).catch(() => 'Booted')
    if (!stopped && state !== 'Booted') ended()
  }
  try {
    const watcher = watch(folder, (_event, file) => {
      if (file !== 'device.plist') return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void look(), SETTLE_MS)
    })
    watcher.on('error', () => watcher.close())
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      watcher.close()
    }
  } catch {
    return () => {}
  }
}
