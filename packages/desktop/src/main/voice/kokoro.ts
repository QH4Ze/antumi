import path from 'node:path'
import { KOKORO_VOICES, type KokoroVoice, type ReadAloudResult } from '../../shared/read-aloud'
import { speakWithKokoro } from './kokoro-runner'
import { defaultExtractTarBz2, findFile, pathStat, type ExtractArchiveFn, type ResolvedLocalRuntime } from './sherpa-runtime'
import type { SpeechPart, SpeechRuntimeManager } from './speech-runtime'
import { KOKORO_ARCHIVE, orderedGithubUrls, runtimePlatformKey, SPEECH_RUNTIMES } from './voice-manifest'

export type KokoroModel = { dir: string; model: string; voices: string; tokens: string; lexicons: string[]; rules: string[] }

export function kokoroParts(platform: string, arch: string, extract: ExtractArchiveFn = defaultExtractTarBz2): SpeechPart[] | null {
  const key = runtimePlatformKey(platform, arch)
  if (!key) return null
  const runtime = SPEECH_RUNTIMES[key]
  return [
    { name: 'runtime', file: runtime, urls: (source) => orderedGithubUrls(runtime.githubUrl, source), extract, find: (dir) => findKokoroRuntime(dir, platform) },
    { name: 'model', file: KOKORO_ARCHIVE, urls: (source) => orderedGithubUrls(KOKORO_ARCHIVE.githubUrl, source), extract, find: async (dir) => (await findKokoroModel(dir)) && {} }
  ]
}

async function findKokoroRuntime(dir: string, platform: string): Promise<ResolvedLocalRuntime | null> {
  const executable = await findFile(dir, [platform === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts'])
  if (!executable) return null
  const binDir = path.dirname(executable)
  const lib = path.join(path.dirname(binDir), 'lib')
  return { executable, binDir, libDir: (await pathStat(lib))?.isDirectory() ? lib : null }
}

export async function findKokoroModel(root: string): Promise<KokoroModel | null> {
  const model = await findFile(root, ['model.int8.onnx'])
  if (!model) return null
  const dir = path.dirname(model)
  const at = (name: string) => path.join(dir, name)
  const found: KokoroModel = {
    dir, model, voices: at('voices.bin'), tokens: at('tokens.txt'),
    lexicons: [at('lexicon-us-en.txt'), at('lexicon-zh.txt')],
    rules: [at('date-zh.fst'), at('number-zh.fst')]
  }
  for (const file of [found.voices, found.tokens, ...found.lexicons, ...found.rules]) {
    if (!(await pathStat(file))?.isFile()) return null
  }
  return found
}

export async function speakKokoro(files: SpeechRuntimeManager, speaker: KokoroVoice, text: string, platform: string, signal: AbortSignal): Promise<ReadAloudResult> {
  const runtime = await findKokoroRuntime(files.partDir('runtime'), platform)
  const model = await findKokoroModel(files.partDir('model'))
  if (!runtime || !model) return { ok: false, code: 'not-installed', message: 'Kokoro is not installed' }
  return speakWithKokoro({ runtime, model }, KOKORO_VOICES[speaker], text, platform, signal)
}
