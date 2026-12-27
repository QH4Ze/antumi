import { z } from 'zod'
import { KokoroVoice, QwenVoice, READ_ALOUD_PRESET_INFO, ReadAloudEngine, ReadAloudLocalModel, ReadAloudPreset, type ReadAloudVoice } from '../../../shared/read-aloud'
import { VoiceDownloadSource } from '../../../shared/voice'

const ReadAloudPreferencesObject = z.object({
  // Off by default; replies get their button once this is on and the voice picked is ready.
  enabled: z.boolean().catch(false),
  engine: ReadAloudEngine.catch('local'),
  // On, a turn that ends in the chat in view is read without asking.
  auto: z.boolean().catch(false),
  speed: z.number().min(0.75).max(2).catch(1.25),
  // Null until the user picks: the better one this computer can run.
  localModel: ReadAloudLocalModel.nullable().catch(null),
  qwenVoice: QwenVoice.catch('vivian'),
  kokoroVoice: KokoroVoice.catch('female-1'),
  downloadSource: VoiceDownloadSource.catch('mirror'),
  preset: ReadAloudPreset.catch('siliconflow'),
  baseUrl: z.string().max(500).catch(READ_ALOUD_PRESET_INFO.siliconflow.baseUrl),
  model: z.string().max(200).catch(READ_ALOUD_PRESET_INFO.siliconflow.model),
  voice: z.string().max(200).catch('claire')
})

export const DEFAULT_READ_ALOUD_PREFERENCES = ReadAloudPreferencesObject.parse({})
export const ReadAloudPreferences = ReadAloudPreferencesObject.catch(DEFAULT_READ_ALOUD_PREFERENCES)
export type ReadAloudPreferences = z.infer<typeof ReadAloudPreferences>

export function voiceOf(prefs: ReadAloudPreferences, localModel: ReadAloudLocalModel): ReadAloudVoice {
  if (prefs.engine === 'local') return localModel === 'qwen' ? { engine: 'qwen', speaker: prefs.qwenVoice } : { engine: 'kokoro', speaker: prefs.kokoroVoice }
  return { engine: 'cloud', preset: prefs.preset, baseUrl: prefs.baseUrl, model: prefs.model, voice: prefs.voice }
}
