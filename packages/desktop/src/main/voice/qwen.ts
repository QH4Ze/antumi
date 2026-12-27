import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { QwenVoice, ReadAloudResult } from '../../shared/read-aloud'
import { qwenText } from './model-text'
import { findFile, pathStat, type ExtractArchiveFn } from './sherpa-runtime'
import type { SpeechPart } from './speech-runtime'
import { unzip } from './unzip'
import { orderedGithubUrls, QWEN_MODEL, QWEN_RUNTIMES, qwenModelUrls, runtimePlatformKey } from './voice-manifest'

const RATE = 24_000
// The model holds over a gigabyte: it goes soon after the last thing it says.
const IDLE_MS = 60_000
const ANSWER_MS = 90_000
// One voice from piece to piece: without a seed each is drawn anew.
const SEED = 7

export async function qwenParts(platform: string, arch: string, extract: ExtractArchiveFn = unzip): Promise<SpeechPart[] | null> {
  const key = runtimePlatformKey(platform, arch)
  const runtime = key && QWEN_RUNTIMES[key]
  if (!runtime || (platform === 'linux' && !(await hasVulkanLoader()))) return null
  return [
    {
      name: 'runtime', file: runtime, urls: (source) => orderedGithubUrls(runtime.githubUrl, source), extract,
      find: async (dir) => { const executable = await qwenProgram(dir, platform); return executable ? { executable } : null },
      check: async (dir) => { const executable = await qwenProgram(dir, platform); return executable && await hasGraphicsCard(executable) ? 'ok' : 'no-graphics-card' }
    },
    { name: 'model', file: QWEN_MODEL, urls: qwenModelUrls, find: async (dir) => (await pathStat(path.join(dir, QWEN_MODEL.filename)))?.size === QWEN_MODEL.bytes ? {} : null }
  ]
}

export const qwenProgram = (dir: string, platform: string): Promise<string | null> => findFile(dir, [platform === 'win32' ? 'speech.exe' : 'speech'])

// The build for Linux does not start without it.
async function hasVulkanLoader(): Promise<boolean> {
  for (const dir of ['/usr/lib/x86_64-linux-gnu', '/usr/lib64', '/usr/lib', '/lib/x86_64-linux-gnu']) if (await pathStat(path.join(dir, 'libvulkan.so.1'))) return true
  return false
}

async function hasGraphicsCard(executable: string): Promise<boolean> {
  const { stdout } = await promisify(execFile)(executable, ['devices'], { timeout: 30_000, windowsHide: true })
  return listsGraphicsCard(stdout)
}

// A line a device: its name, its kind, what it is.
export const listsGraphicsCard = (devices: string): boolean => devices.split('\n').some((line) => /^\S+\s+i?gpu\s/.test(line))

const Answer = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('fatal'), error: z.object({ message: z.string() }) }),
  z.object({ type: z.literal('chunk'), id: z.string(), pcm: z.string() }),
  z.object({ type: z.literal('end'), id: z.string() }),
  z.object({ type: z.literal('cancelled'), id: z.string() }),
  z.object({ type: z.literal('error'), id: z.string().optional(), error: z.object({ message: z.string() }) })
])

type Asked = { pcm: Buffer[]; settle: (result: ReadAloudResult) => void }

// Qwen3-TTS in a process that stays while a reply is read: loading it takes longer than a sentence.
export class QwenSpeaker {
  private child: ChildProcessWithoutNullStreams | null = null
  private readonly asked = new Map<string, Asked>()
  private idle: NodeJS.Timeout | null = null
  private count = 0

  constructor(private readonly run = (program: string, args: string[]) => spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })) {}

  speak(program: string, model: string, voice: QwenVoice, text: string, signal: AbortSignal): Promise<ReadAloudResult> {
    if (signal.aborted) return Promise.resolve(CANCELED)
    if (this.idle) clearTimeout(this.idle)
    const child = this.child ?? this.start(program, model)
    const id = String(++this.count)
    return new Promise<ReadAloudResult>((resolve) => {
      const timer = setTimeout(() => { settle({ ok: false, code: 'timeout', message: 'The local voice took too long' }); this.close() }, ANSWER_MS)
      const onAbort = () => { this.send(child, { type: 'cancel', id }); settle(CANCELED) }
      const settle = (result: ReadAloudResult) => {
        if (!this.asked.delete(id)) return
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        if (this.asked.size === 0) this.idle = setTimeout(() => this.close(), IDLE_MS).unref()
        resolve(result)
      }
      this.asked.set(id, { pcm: [], settle })
      signal.addEventListener('abort', onAbort, { once: true })
      const spoken = qwenText(text)
      // Now and then a model of this kind does not find its end: no speech is this slow.
      this.send(child, { type: 'synthesize', id, text: spoken, voice, seed: SEED, max_seconds: 5 + spoken.length * 0.6 })
    })
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    const { child } = this
    this.child = null
    child?.kill()
    this.failAll('The local voice stopped')
  }

  private start(program: string, model: string): ChildProcessWithoutNullStreams {
    const child = this.run(program, ['worker', model, '--device', 'gpu'])
    this.child = child
    let stderr = ''
    const ended = (reason: string) => {
      if (this.child !== child) return
      this.child = null
      this.failAll(reason)
    }
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2000) })
    child.stdin.on('error', () => {})
    child.once('error', (error) => ended(error.message))
    child.once('close', (code) => ended(stderr.trim().split(/\r?\n/).at(-1)?.slice(0, 240) || `speech exited with code ${String(code)}`))
    createInterface({ input: child.stdout }).on('line', (line) => { if (this.child === child) this.hear(line) })
    return child
  }

  private send(child: ChildProcessWithoutNullStreams, message: object): void {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private hear(line: string): void {
    const answer = Answer.safeParse(parseJson(line)).data
    if (!answer || answer.type === 'ready') return
    if (answer.type === 'fatal') { this.failAll(answer.error.message); return }
    const asked = answer.id === undefined ? undefined : this.asked.get(answer.id)
    if (!asked) return
    switch (answer.type) {
      case 'chunk': asked.pcm.push(Buffer.from(answer.pcm, 'base64')); return
      case 'cancelled': asked.settle(CANCELED); return
      case 'error': asked.settle({ ok: false, code: 'process-failed', message: answer.error.message }); return
      case 'end': asked.settle({ ok: true, audio: wav(Buffer.concat(asked.pcm)), type: 'audio/wav' })
    }
  }

  private failAll(message: string): void {
    for (const { settle } of [...this.asked.values()]) settle({ ok: false, code: 'process-failed', message })
  }
}

const CANCELED: ReadAloudResult = { ok: false, code: 'canceled', message: 'Speech stopped' }

function parseJson(line: string): unknown {
  try { return JSON.parse(line) } catch { return null }
}

// 16-bit mono samples with a WAVE header before them.
function wav(pcm: Buffer): Uint8Array<ArrayBuffer> {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40)
  return new Uint8Array(Buffer.concat([header, pcm]))
}
