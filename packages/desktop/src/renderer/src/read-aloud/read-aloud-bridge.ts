import { ReadAloudInstallState, ReadAloudResult, type ReadAloudLocalModel, type ReadAloudPreset, type ReadAloudRequest } from '../../../shared/read-aloud'
import { inOverviewWindow } from '../overview-window-kind'
import { VoiceSecretState, type VoiceDownloadSource } from '../../../shared/voice'

// Main speaks for its main window alone.
export function canReadAloud(): boolean {
  return !inOverviewWindow() && typeof window !== 'undefined' && typeof window.antumi?.readAloudSpeak === 'function'
}

const installState = (raw: unknown): ReadAloudInstallState | null => ReadAloudInstallState.safeParse(raw).data ?? null
const secretState = (raw: unknown): VoiceSecretState | null => VoiceSecretState.safeParse(raw).data ?? null

export async function getReadAloudInstallState(model: ReadAloudLocalModel): Promise<ReadAloudInstallState | null> {
  return installState(await window.antumi?.readAloudInstallState?.(model).catch(() => null))
}

export async function installReadAloud(model: ReadAloudLocalModel, source: VoiceDownloadSource): Promise<ReadAloudInstallState | null> {
  return installState(await window.antumi?.readAloudInstallStart?.({ model, source }).catch(() => null))
}

export async function cancelReadAloudInstall(model: ReadAloudLocalModel): Promise<void> {
  await window.antumi?.readAloudInstallCancel?.(model).catch(() => {})
}

export async function uninstallReadAloud(model: ReadAloudLocalModel): Promise<ReadAloudInstallState | null> {
  return installState(await window.antumi?.readAloudUninstall?.(model).catch(() => null))
}

export function onReadAloudInstallState(listener: (state: ReadAloudInstallState) => void): () => void {
  return window.antumi?.onReadAloudInstallState?.((raw) => {
    const state = installState(raw)
    if (state) listener(state)
  }) ?? (() => {})
}

export async function getReadAloudSecretState(preset: ReadAloudPreset): Promise<VoiceSecretState | null> {
  return secretState(await window.antumi?.readAloudSecretState?.(preset).catch(() => null))
}

export async function saveReadAloudKey(preset: ReadAloudPreset, apiKey: string): Promise<VoiceSecretState | null> {
  return secretState(await window.antumi?.readAloudSaveKey?.({ preset, apiKey }).catch(() => null))
}

export async function speakPiece(request: ReadAloudRequest): Promise<ReadAloudResult> {
  const parsed = ReadAloudResult.safeParse(await window.antumi?.readAloudSpeak?.(request).catch(() => null))
  return parsed.data ?? { ok: false, code: 'invalid-response', message: 'No answer from the main process' }
}

export function stopSpeaking(): void {
  void window.antumi?.readAloudStop?.().catch(() => {})
}
