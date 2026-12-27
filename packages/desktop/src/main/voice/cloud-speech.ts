import { z } from 'zod'
import { READ_ALOUD_PRESET_INFO, speechEndpointUrl, type ReadAloudCloudConfig, type ReadAloudResult } from '../../shared/read-aloud'
import { validateVoiceBaseUrl } from '../../shared/voice'
import { extractErrorDetail, QUOTA_DETAIL_RE, type VoiceFetch } from './openai-stt-client'

const TIMEOUT_MS = 45_000
const MAX_AUDIO_BYTES = 32 * 1024 * 1024

const QwenAnswer = z.object({ output: z.object({ audio: z.object({ url: z.string().min(1) }) }) })

export type CloudSpeechOptions = {
  config: ReadAloudCloudConfig
  apiKey: string | null
  text: string
  fetchImpl: VoiceFetch
  signal: AbortSignal
}

// One piece of a reply, said by a cloud service: OpenAI's /audio/speech, which most speak, or
// Alibaba's own for Qwen-TTS, which answers with where the audio is.
export async function speakInCloud({ config, apiKey, text, fetchImpl, signal }: CloudSpeechOptions): Promise<ReadAloudResult> {
  const info = READ_ALOUD_PRESET_INFO[config.preset]
  const checked = validateVoiceBaseUrl(config.preset === 'custom' ? config.baseUrl : info.baseUrl)
  if (!checked.ok) return { ok: false, code: 'invalid-url', message: `Invalid speech endpoint URL (${checked.reason})` }
  if (info.requiresKey && !apiKey) return { ok: false, code: 'api-key-missing', message: 'No API key is saved for this service' }

  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const either = AbortSignal.any([signal, timeout])
  const qwen = config.preset === 'aliyun'
  try {
    const response = await fetchImpl(qwen ? `${checked.url}/services/aigc/multimodal-generation/generation` : speechEndpointUrl(checked.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify(qwen
        ? { model: config.model, input: { text, voice: config.voice } }
        : { model: config.model, input: text, voice: config.preset === 'siliconflow' ? `${config.model}:${config.voice}` : config.voice, response_format: 'mp3' }),
      signal: either
    })
    if (!response.ok) return refusal(response.status, extractErrorDetail(await response.text()))
    if (!qwen) return await audioOf(response, 'audio/mpeg')
    const answer = QwenAnswer.safeParse(await response.json())
    const url = answer.success ? qwenAudioUrl(answer.data.output.audio.url) : null
    if (!url) return { ok: false, code: 'invalid-response', message: 'The service returned no audio' }
    const audio = await fetchImpl(url, { signal: either })
    return audio.ok ? await audioOf(audio, 'audio/wav') : { ok: false, code: 'network-error', message: `HTTP ${audio.status}` }
  } catch (error) {
    if (signal.aborted) return { ok: false, code: 'canceled', message: 'Speech stopped' }
    if (timeout.aborted) return { ok: false, code: 'timeout', message: 'The speech service took too long' }
    return { ok: false, code: 'network-error', message: error instanceof Error ? error.message : String(error) }
  }
}

// It is given over plain http; the same address answers over https. Nowhere but Alibaba's storage.
function qwenAudioUrl(raw: string): string | null {
  if (!URL.canParse(raw)) return null
  const url = new URL(raw)
  if (!url.hostname.endsWith('.aliyuncs.com')) return null
  url.protocol = 'https:'
  return url.href
}

async function audioOf(response: Response, fallback: string): Promise<ReadAloudResult> {
  const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
  if (type.startsWith('text/') || type === 'application/json') {
    return { ok: false, code: 'invalid-response', message: extractErrorDetail(await response.text()) || 'The service returned no audio' }
  }
  const audio = new Uint8Array(await response.arrayBuffer())
  if (audio.byteLength === 0 || audio.byteLength > MAX_AUDIO_BYTES) return { ok: false, code: 'invalid-response', message: 'The service returned no usable audio' }
  return { ok: true, audio, type: type.startsWith('audio/') ? type : fallback }
}

function refusal(status: number, detail: string): ReadAloudResult {
  const message = detail || `HTTP ${status}`
  if (status === 402 || (QUOTA_DETAIL_RE.test(message) && [400, 403, 429].includes(status))) return { ok: false, code: 'quota-exhausted', message }
  if (status === 401 || status === 403) return { ok: false, code: 'auth-failed', message }
  if (status === 429) return { ok: false, code: 'rate-limited', message }
  return { ok: false, code: 'network-error', message: `HTTP ${status}: ${message}` }
}
