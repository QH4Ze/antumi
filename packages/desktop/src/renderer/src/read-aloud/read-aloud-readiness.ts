import { useEffect } from 'react'
import { create } from 'zustand'
import { READ_ALOUD_LOCAL_MODELS, READ_ALOUD_PRESET_INFO, type ReadAloudInstallState, type ReadAloudLocalModel, type ReadAloudPreset } from '../../../shared/read-aloud'
import type { VoiceSecretState } from '../../../shared/voice'
import { canReadAloud, getReadAloudInstallState, getReadAloudSecretState, onReadAloudInstallState } from './read-aloud-bridge'
import type { ReadAloudPreferences } from './read-aloud-preferences'

type Readiness = { installs: Partial<Record<ReadAloudLocalModel, ReadAloudInstallState>>; secrets: Partial<Record<ReadAloudPreset, VoiceSecretState>> }

// Held once for the window: every reply asks whether there is a voice to read it.
export const useReadAloudReadiness = create<Readiness>()(() => ({ installs: {}, secrets: {} }))

let following = false
const asked = new Set<ReadAloudPreset>()

export function followReadAloudInstall(): void {
  if (following) return
  following = true
  const hold = (install: ReadAloudInstallState) => useReadAloudReadiness.setState(({ installs }) => ({ installs: { ...installs, [install.model]: install } }))
  onReadAloudInstallState(hold)
  for (const model of READ_ALOUD_LOCAL_MODELS) void getReadAloudInstallState(model).then((install) => { if (install) hold(install) })
}

export function setReadAloudSecret(preset: ReadAloudPreset, state: VoiceSecretState): void {
  useReadAloudReadiness.setState(({ secrets }) => ({ secrets: { ...secrets, [preset]: state } }))
}

// `again`: a key shared with voice input may have been saved or cleared there since.
export function askReadAloudSecret(preset: ReadAloudPreset, again = false): void {
  if (asked.has(preset) && !again) return
  asked.add(preset)
  void getReadAloudSecretState(preset).then((state) => { if (state) setReadAloudSecret(preset, state) })
}

// The local model in use: the one picked, or the better one, where this computer can run it.
export function localModelOf({ localModel }: ReadAloudPreferences, { installs }: Pick<Readiness, 'installs'>): ReadAloudLocalModel {
  return localModel === 'kokoro' || installs.qwen?.supported === false ? 'kokoro' : 'qwen'
}

export function isReady(prefs: ReadAloudPreferences, { installs, secrets }: Readiness): boolean {
  if (prefs.engine === 'local') return installs[localModelOf(prefs, { installs })]?.ready ?? false
  return Boolean(prefs.model.trim() && prefs.voice.trim()) && (!READ_ALOUD_PRESET_INFO[prefs.preset].requiresKey || (secrets[prefs.preset]?.hasApiKey ?? false))
}

// Asks main nothing while reading aloud is off.
export function useCanReadAloud(prefs: ReadAloudPreferences): boolean {
  const on = prefs.enabled && canReadAloud()
  const ready = useReadAloudReadiness((state) => isReady(prefs, state))
  useEffect(() => {
    if (!on) return
    if (prefs.engine === 'local') followReadAloudInstall()
    else askReadAloudSecret(prefs.preset)
  }, [on, prefs.engine, prefs.preset])
  return on && ready
}
