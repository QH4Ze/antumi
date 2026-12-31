import { Alert, AppState, Linking } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { PROJECT_GITHUB_URL } from '@antumi/protocol'
import { create } from 'zustand'
import { installApk } from './android-connection'
import { t } from './i18n'
import { useSession } from './session'
import { updateFailure } from './update-failure'
import type { Update } from './updates'

type Stage = { kind: 'downloading'; percent: number | null }
  | { kind: 'downloadFailed'; message: string; mirrored?: boolean }
  | { kind: 'idle' | 'cancelling' | 'downloaded' | 'installing' | 'ready' | 'installFailed' }

export const apkUpdatesAvailable = Boolean(installApk)
export const useApkUpdate = create<{ update: Update | null; visible: boolean; stage: Stage }>()(() => ({
  update: null, visible: false, stage: { kind: 'idle' }
}))

let transfer: AbortController | null = null
let downloaded: Update | null = null
const APK_NAME = 'antumi-update.apk'

class ApkChecksumError extends Error {}

export function downloadInBrowser(update: Update): void {
  void Linking.openURL(update.url).catch(() => Alert.alert(t('updateBrowserFailed')))
}

export function openApkUpdate(update: Update): void {
  if (!apkUpdatesAvailable) return downloadInBrowser(update)
  if (transfer || useApkUpdate.getState().stage.kind === 'installing') {
    useApkUpdate.setState({ visible: true })
    return
  }
  const cached = downloaded?.url === update.url && downloaded.digest === update.digest && new File(Paths.cache, APK_NAME).exists
  useApkUpdate.setState({ update, visible: true, stage: { kind: cached ? 'downloaded' : 'idle' } })
  if (cached) void installDownloadedApk()
  else void downloadApk()
}

export async function downloadApk(source: 'preferred' | 'github' = 'preferred'): Promise<void> {
  const { update, stage } = useApkUpdate.getState()
  if (!update || transfer || (stage.kind !== 'idle' && stage.kind !== 'downloadFailed')) return

  const controller = new AbortController()
  const { signal } = controller
  transfer = controller
  downloaded = null
  useApkUpdate.setState({ stage: { kind: 'downloading', percent: null } })
  // Older cached releases lack a GitHub digest. Only download those from GitHub itself.
  const mirror = source === 'preferred' && update.digest ? useSession.getState().settings.apkMirror : undefined
  let apk: File | undefined
  try {
    if (!update.url.startsWith(`${PROJECT_GITHUB_URL}/releases/download/mobile-v`) || !update.url.endsWith('.apk')) {
      throw new Error('Unexpected APK download URL')
    }
    apk = new File(Paths.cache, APK_NAME)
    const url = mirror ? `${mirror}/${update.url}` : update.url
    const file = await File.downloadFileAsync(url, apk, {
      idempotent: true,
      signal,
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (signal.aborted || transfer !== controller || totalBytes <= 0) return
        const percent = Math.min(100, Math.floor(bytesWritten / totalBytes * 100))
        useApkUpdate.setState({ stage: { kind: 'downloading', percent } })
      }
    })
    if (signal.aborted || !file.size) throw new Error('APK download did not complete')
    if (update.digest && `sha256:${await file.digest('SHA-256')}` !== update.digest) {
      throw new ApkChecksumError()
    }
    if (signal.aborted) throw new Error('APK download cancelled')
    downloaded = update
    useApkUpdate.setState({ stage: { kind: 'downloaded' } })
  } catch (error) {
    try { if (apk?.exists) apk.delete() } catch { /* Android can evict cached files at any time. */ }
    const message = error instanceof ApkChecksumError ? t('updateChecksumFailed')
      : updateFailure(error, mirror ? 'updateMirrorFailed' : 'updateDownloadFailed')
    useApkUpdate.setState({ stage: signal.aborted ? { kind: 'idle' }
      : { kind: 'downloadFailed', message, mirrored: Boolean(mirror) } })
  } finally {
    transfer = null
  }
  if (downloaded) void installDownloadedApk()
}

export function cancelApkDownload(): void {
  if (!transfer || useApkUpdate.getState().stage.kind !== 'downloading') return
  transfer.abort()
  useApkUpdate.setState({ stage: { kind: 'cancelling' } })
}

export function closeApkUpdate(): void {
  cancelApkDownload()
  useApkUpdate.setState({ visible: false })
}

export async function installDownloadedApk(automatic = true): Promise<void> {
  const { stage, visible } = useApkUpdate.getState()
  if (!installApk || !visible || AppState.currentState !== 'active') return
  if (stage.kind !== 'downloaded' && (automatic || (stage.kind !== 'ready' && stage.kind !== 'installFailed'))) return

  useApkUpdate.setState({ stage: { kind: 'installing' } })
  try {
    const apk = new File(Paths.cache, APK_NAME)
    if (!apk.exists) {
      downloaded = null
      useApkUpdate.setState({ stage: { kind: 'downloadFailed', message: t('updateApkMissing') } })
      return
    }
    await installApk(apk.contentUri)
    useApkUpdate.setState({ stage: { kind: 'ready' } })
  } catch {
    useApkUpdate.setState({ stage: { kind: 'installFailed' } })
  }
}
