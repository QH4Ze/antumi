import path from 'node:path'
import { READ_ALOUD_PRESET_INFO, type ReadAloudInstallState, type ReadAloudLocalModel, type ReadAloudPreset, type ReadAloudRequest, type ReadAloudResult } from '../../shared/read-aloud'
import { shouldBypassVoiceProxy, type VoiceDownloadSource, type VoiceSecretState } from '../../shared/voice'
import { speakInCloud } from './cloud-speech'
import { kokoroParts, speakKokoro } from './kokoro'
import type { VoiceFetch } from './openai-stt-client'
import { qwenParts, qwenProgram, QwenSpeaker } from './qwen'
import type { ExtractArchiveFn } from './sherpa-runtime'
import { SpeechRuntimeManager, type SpeechPart } from './speech-runtime'
import { QWEN_MODEL } from './voice-manifest'
import { VoiceSecretStore, type SecretCipher } from './voice-secret-store'

export type ReadAloudServiceDeps = {
  voiceDir: string
  platform: string
  arch: string
  cipher: SecretCipher
  // Voice input's, for the services both use.
  voiceSecrets: VoiceSecretStore
  fetchImpl: VoiceFetch
  directFetchImpl?: VoiceFetch
  extractArchive?: ExtractArchiveFn
  onInstallStateChanged?: (state: ReadAloudInstallState) => void
}

export class ReadAloudService {
  private readonly models: Record<ReadAloudLocalModel, Promise<SpeechRuntimeManager>>
  private readonly qwen = new QwenSpeaker()
  // A file of its own: voice input's, read by an older Antumi, is dropped whole for one service it
  // does not know.
  private readonly ownSecrets: VoiceSecretStore
  private speaking = new AbortController()

  constructor(private readonly deps: ReadAloudServiceDeps) {
    this.ownSecrets = new VoiceSecretStore(path.join(deps.voiceDir, 'read-aloud-secrets.json'), deps.cipher)
    const files = async (model: ReadAloudLocalModel, parts: SpeechPart[] | null | Promise<SpeechPart[] | null>) => new SpeechRuntimeManager({
      model,
      dir: path.join(deps.voiceDir, 'read-aloud', model),
      platform: deps.platform,
      parts: await parts,
      fetchImpl: deps.fetchImpl,
      directFetchImpl: deps.directFetchImpl,
      onStateChange: deps.onInstallStateChanged
    })
    this.models = {
      qwen: files('qwen', qwenParts(deps.platform, deps.arch, deps.extractArchive)),
      kokoro: files('kokoro', kokoroParts(deps.platform, deps.arch, deps.extractArchive))
    }
  }

  async getInstallState(model: ReadAloudLocalModel): Promise<ReadAloudInstallState> {
    return (await this.models[model]).getState()
  }

  async install(model: ReadAloudLocalModel, source: VoiceDownloadSource): Promise<ReadAloudInstallState> {
    return (await this.models[model]).install(source)
  }

  async cancelInstall(model: ReadAloudLocalModel): Promise<void> {
    (await this.models[model]).cancel()
  }

  async uninstall(model: ReadAloudLocalModel): Promise<ReadAloudInstallState> {
    this.stop()
    if (model === 'qwen') this.qwen.close()
    return (await this.models[model]).uninstall()
  }

  private secrets(preset: ReadAloudPreset): VoiceSecretStore {
    return READ_ALOUD_PRESET_INFO[preset].sharesVoiceKey ? this.deps.voiceSecrets : this.ownSecrets
  }

  async getSecretState(preset: ReadAloudPreset): Promise<VoiceSecretState> {
    const secrets = this.secrets(preset)
    return { hasApiKey: await secrets.hasKey(preset), encryptionAvailable: secrets.isEncryptionAvailable() }
  }

  async saveApiKey(preset: ReadAloudPreset, apiKey: string): Promise<VoiceSecretState> {
    await this.secrets(preset).setKey(preset, apiKey)
    return this.getSecretState(preset)
  }

  async speak({ text, voice }: ReadAloudRequest): Promise<ReadAloudResult> {
    const { signal } = this.speaking
    if (voice.engine === 'kokoro') return speakKokoro(await this.models.kokoro, voice.speaker, text, this.deps.platform, signal)
    if (voice.engine === 'qwen') {
      const files = await this.models.qwen
      const program = await files.isReady() ? await qwenProgram(files.partDir('runtime'), this.deps.platform) : null
      if (!program) return { ok: false, code: 'not-installed', message: 'Qwen3-TTS is not installed' }
      return this.qwen.speak(program, path.join(files.partDir('model'), QWEN_MODEL.filename), voice.speaker, text, signal)
    }
    const baseUrl = voice.preset === 'custom' ? voice.baseUrl : READ_ALOUD_PRESET_INFO[voice.preset].baseUrl
    return speakInCloud({
      config: voice,
      apiKey: await this.secrets(voice.preset).getKey(voice.preset),
      text,
      fetchImpl: shouldBypassVoiceProxy(baseUrl) ? (this.deps.directFetchImpl ?? this.deps.fetchImpl) : this.deps.fetchImpl,
      signal
    })
  }

  // Everything being made now; what is asked for next is not touched.
  stop(): void {
    this.speaking.abort()
    this.speaking = new AbortController()
  }

  dispose(): void {
    for (const files of Object.values(this.models)) void files.then((manager) => manager.cancel())
    this.speaking.abort()
    this.qwen.close()
  }
}
