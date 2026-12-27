import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ReadAloudResult } from '../../shared/read-aloud'
import { kokoroText } from './model-text'
import { sherpaRuntimeEnv } from './sherpa-runner'
import type { KokoroModel } from './kokoro'
import type { ResolvedLocalRuntime } from './sherpa-runtime'

const TIMEOUT_MS = 120_000

export function kokoroArgs(model: KokoroModel, speaker: number, output: string, text: string, threads: number): string[] {
  return [
    `--kokoro-model=${model.model}`,
    `--kokoro-voices=${model.voices}`,
    `--kokoro-tokens=${model.tokens}`,
    `--kokoro-lexicon=${model.lexicons.join(',')}`,
    `--tts-rule-fsts=${model.rules.join(',')}`,
    `--num-threads=${Math.max(1, Math.min(4, Math.floor(threads)))}`,
    `--sid=${speaker}`,
    `--output-filename=${output}`,
    '--',
    text
  ]
}

// One process a piece, gone once it is said: no memory is held between readings.
export async function speakWithKokoro({ runtime, model }: { runtime: ResolvedLocalRuntime; model: KokoroModel }, speaker: number, text: string, platform: string, signal: AbortSignal): Promise<ReadAloudResult> {
  const spoken = kokoroText(text)
  if (!/[\p{L}\p{N}]/u.test(spoken)) return { ok: false, code: 'invalid-response', message: 'Nothing to say' }
  const dir = path.join(os.tmpdir(), 'antumi-voice')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const output = path.join(dir, `${randomUUID()}.wav`)
  try {
    const { code, stderr } = await run(runtime.executable, kokoroArgs(model, speaker, output, spoken, os.cpus().length / 2), sherpaRuntimeEnv(runtime, platform), signal)
    if (code !== 0) return { ok: false, code: 'process-failed', message: stderr.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 240) || `sherpa-onnx exited with code ${String(code)}` }
    return { ok: true, audio: new Uint8Array(await readFile(output)), type: 'audio/wav' }
  } catch (error) {
    if (signal.aborted) return { ok: false, code: 'canceled', message: 'Speech stopped' }
    return { ok: false, code: 'process-failed', message: error instanceof Error ? error.message : String(error) }
  } finally {
    await unlink(output).catch(() => {})
  }
}

function run(executable: string, args: string[], env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, signal, timeout: TIMEOUT_MS })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2000) })
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, stderr }))
  })
}
