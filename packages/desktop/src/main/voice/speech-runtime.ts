import { chmod, mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import type { ReadAloudInstallState, ReadAloudLocalModel } from '../../shared/read-aloud'
import type { VoiceDownloadSource } from '../../shared/voice'
import type { VoiceFetch } from './openai-stt-client'
import { directorySize, downloadVerifiedFile, pathStat, runCommand, shouldDownloadDirectly, type ExtractArchiveFn } from './sherpa-runtime'

// One download of a model's: its program, or its weights.
export type SpeechPart = {
  name: 'runtime' | 'model'
  file: { filename: string; bytes: number; sha256: string }
  urls: (source: VoiceDownloadSource) => { label: string; url: string }[]
  // Left out for a file used as it comes, which is then large enough to go on after a break.
  extract?: ExtractArchiveFn
  // What the part holds, or null when a file of it is missing.
  find: (dir: string) => Promise<{ executable?: string } | null>
  // Whether it can do its work on this computer.
  check?: (dir: string) => Promise<'ok' | 'no-graphics-card'>
}

export type SpeechRuntimeDeps = {
  model: ReadAloudLocalModel
  dir: string
  platform: string
  // Null where this computer cannot run the model at all.
  parts: readonly SpeechPart[] | null
  fetchImpl: VoiceFetch
  directFetchImpl?: VoiceFetch
  onStateChange?: (state: ReadAloudInstallState) => void
}

type Progress = Pick<ReadAloudInstallState, 'downloading' | 'bytesDownloaded' | 'extracting' | 'sourceLabel' | 'noGraphicsCard' | 'error'>
const IDLE: Progress = { downloading: false, bytesDownloaded: 0, extracting: false, sourceLabel: null, noGraphicsCard: false, error: null }

class NoGraphicsCard extends Error {}

// Downloads, checks and removes what one local model needs, in a folder of its own: removing it
// never takes the other's files, or voice input's.
export class SpeechRuntimeManager {
  private readonly stagingDir: string
  private active: { controller: AbortController; done: Promise<ReadAloudInstallState> } | null = null
  private progress = IDLE
  private bytesTotal = 0
  private publishedAt = 0

  constructor(private readonly deps: SpeechRuntimeDeps) {
    this.stagingDir = path.join(deps.dir, 'staging')
  }

  partDir(name: SpeechPart['name']): string {
    return path.join(this.deps.dir, name)
  }

  async isReady(): Promise<boolean> {
    const { parts } = this.deps
    if (!parts) return false
    for (const part of parts) if (!(await part.find(this.partDir(part.name)))) return false
    return true
  }

  async getState(): Promise<ReadAloudInstallState> {
    const { model, parts, dir } = this.deps
    return {
      model,
      supported: parts !== null,
      ready: await this.isReady(),
      diskBytes: await directorySize(dir),
      bytesTotal: this.bytesTotal || (parts ?? []).reduce((sum, part) => sum + part.file.bytes, 0),
      ...this.progress
    }
  }

  install(source: VoiceDownloadSource): Promise<ReadAloudInstallState> {
    if (this.active) return this.active.done
    const controller = new AbortController()
    const done = this.run(source, controller.signal).finally(() => { this.active = null })
    this.active = { controller, done }
    return done
  }

  cancel(): void {
    this.active?.controller.abort()
  }

  async uninstall(): Promise<ReadAloudInstallState> {
    this.cancel()
    await this.active?.done
    // Windows lets go of a program's file a moment after it ends.
    await rm(this.deps.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    this.progress = IDLE
    return this.publish()
  }

  private async run(source: VoiceDownloadSource, signal: AbortSignal): Promise<ReadAloudInstallState> {
    try {
      const { parts } = this.deps
      if (!parts) throw new Error(`Unsupported platform: ${this.deps.platform}`)
      const missing: SpeechPart[] = []
      for (const part of parts) if (!(await part.find(this.partDir(part.name)))) missing.push(part)
      this.bytesTotal = missing.reduce((sum, part) => sum + part.file.bytes, 0)
      let before = 0
      for (const part of missing) {
        await this.installPart(part, before, source, signal)
        before += part.file.bytes
      }
      this.progress = IDLE
      await rm(this.stagingDir, { recursive: true, force: true })
    } catch (error) {
      const noGraphicsCard = error instanceof NoGraphicsCard
      this.progress = { ...IDLE, noGraphicsCard, error: signal.aborted || noGraphicsCard ? null : error instanceof Error ? error.message : String(error) }
    } finally {
      this.bytesTotal = 0
    }
    return this.publish()
  }

  private async installPart(part: SpeechPart, before: number, source: VoiceDownloadSource, signal: AbortSignal): Promise<void> {
    const staged = path.join(this.stagingDir, part.name)
    const file = part.extract ? path.join(this.stagingDir, part.file.filename) : path.join(staged, part.file.filename)
    await this.download(part, file, before, source, signal)
    if (part.extract) {
      this.progress = { ...this.progress, bytesDownloaded: before + part.file.bytes, extracting: true }
      void this.publish()
      await rm(staged, { recursive: true, force: true })
      await mkdir(staged, { recursive: true })
      await part.extract(file, staged, signal)
      await rm(file, { force: true })
    }
    const found = await part.find(staged)
    if (!found) throw new Error(`${part.file.filename} is missing files`)
    if (found.executable) await this.allowRunning(staged, found.executable)
    if ((await part.check?.(staged)) === 'no-graphics-card') throw new NoGraphicsCard()
    await rm(this.partDir(part.name), { recursive: true, force: true })
    await rename(staged, this.partDir(part.name))
  }

  private async download(part: SpeechPart, file: string, before: number, source: VoiceDownloadSource, signal: AbortSignal): Promise<void> {
    if ((await pathStat(file))?.size === part.file.bytes) return
    let failure: unknown = null
    for (const { label, url } of part.urls(source)) {
      try {
        await downloadVerifiedFile({
          url, destination: file, expectedSha256: part.file.sha256, expectedBytes: part.file.bytes, signal, resume: !part.extract,
          fetchImpl: shouldDownloadDirectly(url) ? (this.deps.directFetchImpl ?? this.deps.fetchImpl) : this.deps.fetchImpl,
          onProgress: (loaded) => {
            this.progress = { ...IDLE, downloading: true, bytesDownloaded: before + loaded, sourceLabel: label }
            this.publishProgress()
          }
        })
        return
      } catch (error) {
        if (signal.aborted) throw error
        failure = error
      }
    }
    throw failure instanceof Error ? failure : new Error(`Could not download ${part.file.filename}`)
  }

  private async allowRunning(dir: string, executable: string): Promise<void> {
    if (this.deps.platform !== 'win32') await chmod(executable, 0o755)
    // Best effort: a quarantined binary would be blocked by Gatekeeper without a word.
    if (this.deps.platform === 'darwin') await runCommand('xattr', ['-dr', 'com.apple.quarantine', dir]).catch(() => {})
  }

  // Several times a second at most, and without looking at the disk.
  private publishProgress(): void {
    const now = Date.now()
    if (now - this.publishedAt < 150) return
    this.publishedAt = now
    this.deps.onStateChange?.({ model: this.deps.model, supported: true, ready: false, diskBytes: 0, bytesTotal: this.bytesTotal, ...this.progress })
  }

  private async publish(): Promise<ReadAloudInstallState> {
    const state = await this.getState()
    this.deps.onStateChange?.(state)
    return state
  }
}
