import { z } from 'zod'
import { VoiceDownloadSource, VoiceErrorCode } from './voice'

// Reading replies aloud: what the window and main say to each other. Beside voice input (voice.ts),
// whose downloads, errors and saved keys it shares.

export const READ_ALOUD_ENGINES = ['local', 'cloud'] as const
export const ReadAloudEngine = z.enum(READ_ALOUD_ENGINES)
export type ReadAloudEngine = z.infer<typeof ReadAloudEngine>

export const READ_ALOUD_PRESETS = ['siliconflow', 'aliyun', 'openai', 'custom'] as const
export const ReadAloudPreset = z.enum(READ_ALOUD_PRESETS)
export type ReadAloudPreset = z.infer<typeof ReadAloudPreset>

// The models that run here: Qwen3-TTS sounds better and wants a graphics card and a large download,
// Kokoro runs anywhere.
export const READ_ALOUD_LOCAL_MODELS = ['qwen', 'kokoro'] as const
export const ReadAloudLocalModel = z.enum(READ_ALOUD_LOCAL_MODELS)
export type ReadAloudLocalModel = z.infer<typeof ReadAloudLocalModel>

export const QWEN_VOICES = ['vivian', 'serena', 'dylan', 'uncle_fu', 'eric', 'ryan', 'aiden'] as const
export const QwenVoice = z.enum(QWEN_VOICES)
export type QwenVoice = z.infer<typeof QwenVoice>

// The speakers offered of Kokoro's hundred, by their number in its voices file.
export const KOKORO_VOICES = {
  'female-1': 3,
  'female-2': 20,
  'female-3': 45,
  'male-1': 62,
  'male-2': 70,
  'male-3': 90
} as const
export const KokoroVoice = z.enum(['female-1', 'female-2', 'female-3', 'male-1', 'male-2', 'male-3'])
export type KokoroVoice = z.infer<typeof KokoroVoice>

export type ReadAloudPresetInfo = {
  baseUrl: string
  model: string
  // By the name the service takes, and whose voice it sounds like; empty where the user types it.
  voices: readonly { id: string; sounds: 'female' | 'male' | null }[]
  requiresKey: boolean
  // The key saved for voice input with the same service serves here too.
  sharesVoiceKey: boolean
  docsUrl: string | null
}

const women = (...ids: string[]) => ids.map((id) => ({ id, sounds: 'female' as const }))
const men = (...ids: string[]) => ids.map((id) => ({ id, sounds: 'male' as const }))

export const READ_ALOUD_PRESET_INFO: Record<ReadAloudPreset, ReadAloudPresetInfo> = {
  siliconflow: {
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'FunAudioLLM/CosyVoice2-0.5B',
    voices: [...women('claire', 'anna', 'bella', 'diana'), ...men('alex', 'benjamin', 'charles', 'david')],
    requiresKey: true,
    sharesVoiceKey: true,
    docsUrl: 'https://cloud.siliconflow.cn/account/ak'
  },
  aliyun: {
    baseUrl: 'https://dashscope.aliyuncs.com/api/v1',
    model: 'qwen3-tts-flash',
    voices: [...women('Cherry', 'Serena', 'Maia'), ...men('Ethan', 'Moon', 'Neil')],
    requiresKey: true,
    sharesVoiceKey: false,
    docsUrl: 'https://help.aliyun.com/zh/model-studio/get-api-key'
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini-tts',
    voices: ['alloy', 'coral', 'nova', 'sage', 'ash', 'echo', 'onyx'].map((id) => ({ id, sounds: null })),
    requiresKey: true,
    sharesVoiceKey: true,
    docsUrl: 'https://platform.openai.com/api-keys'
  },
  custom: {
    baseUrl: 'http://127.0.0.1:8880/v1',
    model: 'tts-1',
    voices: [],
    requiresKey: false,
    sharesVoiceKey: false,
    docsUrl: null
  }
}

// One piece of a reply, well under the shortest limit of the services (Qwen-TTS: 600 characters).
export const MAX_READ_ALOUD_TEXT = 500

export const ReadAloudInstallState = z.object({
  model: ReadAloudLocalModel,
  supported: z.boolean(),
  ready: z.boolean(),
  diskBytes: z.number().nonnegative(),
  downloading: z.boolean(),
  // Of all there is to download; extracting comes after the last byte of each part.
  bytesDownloaded: z.number().nonnegative(),
  bytesTotal: z.number().nonnegative(),
  extracting: z.boolean(),
  sourceLabel: z.string().nullable(),
  // Found out only by running it, before the large part is downloaded.
  noGraphicsCard: z.boolean(),
  error: z.string().nullable()
})
export type ReadAloudInstallState = z.infer<typeof ReadAloudInstallState>

export const ReadAloudInstallRequest = z.object({ model: ReadAloudLocalModel, source: VoiceDownloadSource })

export const ReadAloudCloudConfig = z.object({
  preset: ReadAloudPreset,
  baseUrl: z.string().trim().min(1).max(500),
  model: z.string().trim().min(1).max(200),
  voice: z.string().trim().min(1).max(200)
})
export type ReadAloudCloudConfig = z.infer<typeof ReadAloudCloudConfig>

export const ReadAloudRequest = z.object({
  text: z.string().trim().min(1).max(MAX_READ_ALOUD_TEXT),
  voice: z.discriminatedUnion('engine', [
    z.object({ engine: z.literal('qwen'), speaker: QwenVoice }),
    z.object({ engine: z.literal('kokoro'), speaker: KokoroVoice }),
    ReadAloudCloudConfig.extend({ engine: z.literal('cloud') })
  ])
})
export type ReadAloudRequest = z.infer<typeof ReadAloudRequest>
export type ReadAloudVoice = ReadAloudRequest['voice']

export const ReadAloudResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), audio: z.instanceof(Uint8Array), type: z.string() }),
  z.object({ ok: z.literal(false), code: VoiceErrorCode, message: z.string() })
])
export type ReadAloudResult = z.infer<typeof ReadAloudResult>

export const ReadAloudKeySaveRequest = z.object({ preset: ReadAloudPreset, apiKey: z.string().max(1000) })

// The concrete /audio/speech URL, from a base URL or the whole endpoint.
export function speechEndpointUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  return /\/audio\/speech$/i.test(clean) ? clean : `${clean}/audio/speech`
}
