import type { VoiceDownloadSource } from '../../shared/voice'

export type VoiceRuntimePlatformKey = 'win32-x64' | 'darwin-arm64' | 'darwin-x64' | 'linux-x64'

export type VerifiedArchive = {
  id: string
  filename: string
  bytes: number
  sha256: string
  githubUrl: string
}

export type VerifiedDirectFile = {
  targetName: 'model.int8.onnx' | 'tokens.txt'
  bytes: number
  sha256: string
  url: string
}

export type ModelDownloadPlan =
  | { kind: 'files'; id: string; label: string; totalBytes: number; files: readonly VerifiedDirectFile[] }
  | { kind: 'archive'; id: string; label: string; archive: VerifiedArchive; urls: readonly { label: string; url: string }[] }

export const SHERPA_ONNX_VERSION = '2.0.3'

// Mirror prefixes for GitHub Release downloads in regions where github.com is unreachable.
// Every downloaded archive is SHA256-verified against the pinned official digest before use.
export const GITHUB_RELEASE_MIRRORS = [
  { label: 'gh-proxy.org', prefix: 'https://gh-proxy.org/' },
  { label: 'hk.gh-proxy.org', prefix: 'https://hk.gh-proxy.org/' }
] as const

const RUNTIME_WIN_X64: VerifiedArchive = {
  id: 'sherpa-onnx-win32-x64',
  filename: `sherpa-onnx-v${SHERPA_ONNX_VERSION}-win-x64-shared-MT-Release-no-tts.tar.bz2`,
  bytes: 30_850_705,
  sha256: 'e1536db1fcd1dde829f3cf26dfdbf60909aee6984983f6cd16b03b1352ac43fc',
  githubUrl: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-v${SHERPA_ONNX_VERSION}-win-x64-shared-MT-Release-no-tts.tar.bz2`
}

// Universal binary covers both Apple Silicon (arm64) and Intel (x64) Macs.
const RUNTIME_DARWIN_UNIVERSAL: VerifiedArchive = {
  id: 'sherpa-onnx-darwin-universal2',
  filename: `sherpa-onnx-v${SHERPA_ONNX_VERSION}-osx-universal2-shared-no-tts.tar.bz2`,
  bytes: 43_399_439,
  sha256: '9fa9f41b28b961a32ff538ae640dd54f7e92c3c2942d1a41728f36153e747ce5',
  githubUrl: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-v${SHERPA_ONNX_VERSION}-osx-universal2-shared-no-tts.tar.bz2`
}

const RUNTIME_LINUX_X64: VerifiedArchive = {
  id: 'sherpa-onnx-linux-x64',
  filename: `sherpa-onnx-v${SHERPA_ONNX_VERSION}-linux-x64-shared-no-tts.tar.bz2`,
  bytes: 27_264_882,
  sha256: 'c16987540bc90cd10bab271023b2dcfb0864892b5af74cb1c9a9c7f1c4efe3af',
  githubUrl: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-v${SHERPA_ONNX_VERSION}-linux-x64-shared-no-tts.tar.bz2`
}

export const SHERPA_RUNTIMES: Record<VoiceRuntimePlatformKey, VerifiedArchive> = {
  'win32-x64': RUNTIME_WIN_X64,
  'darwin-arm64': RUNTIME_DARWIN_UNIVERSAL,
  'darwin-x64': RUNTIME_DARWIN_UNIVERSAL,
  'linux-x64': RUNTIME_LINUX_X64
}

export const SENSE_VOICE_ARCHIVE: VerifiedArchive = {
  id: 'sense-voice-int8-2024-07-17',
  filename: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
  bytes: 163_002_883,
  sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e',
  githubUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2'
}

// Official FunAudioLLM/SenseVoiceSmall INT8 weights (identical SHA256 across HF-Mirror, ModelScope and Hugging Face).
const TOKENS_SHA256 = 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'
const TOKENS_BYTES = 315_894

const MODEL_INT8_SHA256 = 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'
const MODEL_INT8_BYTES = 239_233_841

export function runtimePlatformKey(platform: string, arch: string): VoiceRuntimePlatformKey | null {
  if (platform === 'win32' && arch === 'x64') return 'win32-x64'
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) return `darwin-${arch}`
  if (platform === 'linux' && arch === 'x64') return 'linux-x64'
  return null
}

export function orderedGithubUrls(githubUrl: string, source: VoiceDownloadSource): { label: string; url: string }[] {
  const official = { label: 'GitHub', url: githubUrl }
  const mirrors = GITHUB_RELEASE_MIRRORS.map((mirror) => ({ label: mirror.label, url: `${mirror.prefix}${githubUrl}` }))
  return source === 'mirror' ? [...mirrors, official] : [official, ...mirrors]
}

export function runtimeDownloadPlan(platform: string, arch: string, source: VoiceDownloadSource): { archive: VerifiedArchive; urls: { label: string; url: string }[] } | null {
  const key = runtimePlatformKey(platform, arch)
  if (!key) return null
  const archive = SHERPA_RUNTIMES[key]
  return { archive, urls: orderedGithubUrls(archive.githubUrl, source) }
}

// China mirrors (HF-Mirror + ModelScope) serve raw model files directly with pinned SHA256s;
// GitHub Releases serves the smaller bzip2 archive. Both directions fall back across all sources.
export function modelDownloadPlans(source: VoiceDownloadSource): ModelDownloadPlan[] {
  const hfMirror: ModelDownloadPlan = {
    kind: 'files',
    id: 'hf-mirror',
    label: 'HF-Mirror',
    totalBytes: MODEL_INT8_BYTES + TOKENS_BYTES,
    files: [
      {
        targetName: 'tokens.txt',
        bytes: TOKENS_BYTES,
        sha256: TOKENS_SHA256,
        url: 'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt'
      },
      {
        targetName: 'model.int8.onnx',
        bytes: MODEL_INT8_BYTES,
        sha256: MODEL_INT8_SHA256,
        url: 'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx'
      }
    ]
  }

  const modelScope: ModelDownloadPlan = {
    kind: 'files',
    id: 'modelscope',
    label: 'ModelScope',
    totalBytes: MODEL_INT8_BYTES + TOKENS_BYTES,
    files: [
      {
        targetName: 'tokens.txt',
        bytes: TOKENS_BYTES,
        sha256: TOKENS_SHA256,
        url: 'https://www.modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue/resolve/master/tokens.txt'
      },
      {
        targetName: 'model.int8.onnx',
        bytes: MODEL_INT8_BYTES,
        sha256: MODEL_INT8_SHA256,
        url: 'https://www.modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue/resolve/master/model.int8.onnx'
      }
    ]
  }

  const githubArchive: ModelDownloadPlan = {
    kind: 'archive',
    id: 'github-archive',
    label: 'GitHub',
    archive: SENSE_VOICE_ARCHIVE,
    urls: orderedGithubUrls(SENSE_VOICE_ARCHIVE.githubUrl, source)
  }

  const huggingFace: ModelDownloadPlan = {
    kind: 'files',
    id: 'huggingface',
    label: 'Hugging Face',
    totalBytes: MODEL_INT8_BYTES + TOKENS_BYTES,
    files: [
      {
        targetName: 'tokens.txt',
        bytes: TOKENS_BYTES,
        sha256: TOKENS_SHA256,
        url: 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt'
      },
      {
        targetName: 'model.int8.onnx',
        bytes: MODEL_INT8_BYTES,
        sha256: MODEL_INT8_SHA256,
        url: 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx'
      }
    ]
  }

  return source === 'mirror'
    ? [modelScope, hfMirror, githubArchive, huggingFace]
    : [githubArchive, huggingFace, modelScope, hfMirror]
}

// Reading aloud: the same runtime, built with speech synthesis, and Kokoro 82M v1.1-zh (Apache 2.0).
const SPEECH_RUNTIME_DARWIN: VerifiedArchive = {
  id: 'sherpa-onnx-tts-darwin-universal2',
  filename: `sherpa-onnx-v${SHERPA_ONNX_VERSION}-osx-universal2-shared.tar.bz2`,
  bytes: 46_933_788,
  sha256: '563e084981190996f3f5620000b1c62447182ff01ff39dea1158df9dc4fd229c',
  githubUrl: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-v${SHERPA_ONNX_VERSION}-osx-universal2-shared.tar.bz2`
}

export const SPEECH_RUNTIMES: Record<VoiceRuntimePlatformKey, VerifiedArchive> = {
  'win32-x64': {
    id: 'sherpa-onnx-tts-win32-x64',
    filename: `sherpa-onnx-v${SHERPA_ONNX_VERSION}-win-x64-shared-MT-Release.tar.bz2`,
    bytes: 32_180_449,
    sha256: '1d2414ac8921f718ba3188782f80475f525a3d82eeb59cef75ceb9360fbf8182',
    githubUrl: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-v${SHERPA_ONNX_VERSION}-win-x64-shared-MT-Release.tar.bz2`
  },
  'darwin-arm64': SPEECH_RUNTIME_DARWIN,
  'darwin-x64': SPEECH_RUNTIME_DARWIN,
  'linux-x64': {
    id: 'sherpa-onnx-tts-linux-x64',
    filename: `sherpa-onnx-v${SHERPA_ONNX_VERSION}-linux-x64-shared.tar.bz2`,
    bytes: 29_936_514,
    sha256: '615b1bf0140bf09051c15fde6579e48543696352ebd477217d2e69b49d9aec13',
    githubUrl: `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_ONNX_VERSION}/sherpa-onnx-v${SHERPA_ONNX_VERSION}-linux-x64-shared.tar.bz2`
  }
}

export const KOKORO_ARCHIVE: VerifiedArchive = {
  id: 'kokoro-int8-multi-lang-v1_1',
  filename: 'kokoro-int8-multi-lang-v1_1.tar.bz2',
  bytes: 147_052_523,
  sha256: '259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c',
  githubUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2'
}

// Qwen3-TTS 0.6B (Apache 2.0) on speech.cpp (MIT). A graphics card makes it: on a processor alone it
// says a sentence slower than it is heard, so the builds are the ones with Metal and Vulkan.
const SPEECH_CPP_VERSION = '0.20.1'
const speechCpp = (build: string, bytes: number, sha256: string): VerifiedArchive => ({
  id: `speech-cpp-${build}`,
  filename: `speech-${SPEECH_CPP_VERSION}-${build}.zip`,
  bytes,
  sha256,
  githubUrl: `https://github.com/nyosegawa/speech.cpp/releases/download/v${SPEECH_CPP_VERSION}/speech-${SPEECH_CPP_VERSION}-${build}.zip`
})

export const QWEN_RUNTIMES: Record<VoiceRuntimePlatformKey, VerifiedArchive | null> = {
  'win32-x64': speechCpp('windows-x64-vulkan', 21_354_414, 'a90f76ba7594bdb220557a745602df0082bc1742bcba5fee61fd108233b4ffc9'),
  'darwin-arm64': speechCpp('macos-arm64-metal', 7_117_107, 'bb232656cb29c705590288d855c7182725324fa5dbc2852a921f301adfa4e690'),
  'darwin-x64': null,
  'linux-x64': speechCpp('linux-x64-vulkan', 33_843_355, 'b1a2efefd7887ccd2f1891a4e0e92a69b626ed6094a7d7bae32d3d86cf59002a')
}

export const QWEN_MODEL = {
  filename: 'Qwen3-TTS-12Hz-0.6B-CustomVoice-Q6_K.gguf',
  bytes: 994_183_424,
  sha256: '417a2e42aaa992cc1d3eb8aad48fe5bafa78af0c3eaeccc0d8c068a20d4045c5'
}

export function qwenModelUrls(source: VoiceDownloadSource): { label: string; url: string }[] {
  const file = `sakasegawa/Qwen3-TTS-12Hz-0.6B-CustomVoice-GGUF/resolve/main/${QWEN_MODEL.filename}`
  const mirror = { label: 'HF-Mirror', url: `https://hf-mirror.com/${file}` }
  const official = { label: 'Hugging Face', url: `https://huggingface.co/${file}` }
  return source === 'mirror' ? [mirror, official] : [official, mirror]
}
