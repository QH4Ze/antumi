import { readFileSync } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { DeviceId, DeviceSettings } from '@antumi/protocol'
import { writePrivateJson } from '@antumi/protocol/node'

// <home>/devices/settings.json: whether emulators are shown at all, and how.

export const StoredDeviceSettings = DeviceSettings.extend({
  enabled: z.boolean().catch(false),
  lastDeviceId: DeviceId.nullable().catch(null)
})
export type StoredDeviceSettings = z.infer<typeof StoredDeviceSettings>

export class DeviceSettingsFile {
  private saving: Promise<void> = Promise.resolve()
  private unreadable = false

  constructor(private readonly file: string) {}

  load(): StoredDeviceSettings {
    try {
      return StoredDeviceSettings.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        // Off, then, and set aside rather than written over.
        this.unreadable = true
        console.error('[antumi-core] emulator settings could not be read, so emulators are off:', error instanceof Error ? error.message : error)
      }
      return StoredDeviceSettings.parse({})
    }
  }

  // One write at a time, in the order asked.
  save(settings: StoredDeviceSettings): Promise<void> {
    this.saving = this.saving.catch(() => {}).then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true })
      if (this.unreadable) {
        await rename(this.file, `${this.file}.unreadable`)
        this.unreadable = false
      }
      await writePrivateJson(this.file, settings)
    })
    return this.saving
  }

  async settled(): Promise<void> {
    await this.saving.catch(() => {})
  }
}
