import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import readline from 'node:readline'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { StandInContext, type StandInRecord } from './stand-in-context'
import { serveStandInCore } from './stand-in-core'
import type { Preset } from './scenario'

// What the agent under test starts as Antumi's MCP server. The real one runs behind it, over a core
// that is not there, so the tools listed, their descriptions and the check of a call's arguments are
// the real ones; a call that would have reached core is kept and given its preset answer.
const { values, positionals } = parseArgs({ allowPositionals: true, options: { context: { type: 'string' }, records: { type: 'string' }, home: { type: 'string' } } })
const { context: contextFile, records, home } = values
const [command, ...args] = positionals
if (!contextFile || !records || !home || !command) throw new Error('usage: stand-in-mcp --context <file> --records <file> --home <dir> -- <command> [args]')

const context = StandInContext.parse(JSON.parse(readFileSync(contextFile, 'utf8')))
const keep = (record: StandInRecord) => appendFileSync(records, `${JSON.stringify(record)}\n`)

const Request = z.object({ id: z.union([z.string(), z.number()]).optional(), method: z.string().optional(), params: z.unknown().optional() })
const Call = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() })
const Listed = z.object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) })
const Answered = z.object({ result: z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })), isError: z.boolean().optional() }) })

// What core was asked on the call under way, and whether it would have taken it all.
let asked: { taken: boolean } | null = null
await serveStandInCore(home, context, (taken) => { asked = { taken: taken && (asked?.taken ?? true) } })
const takenByCore = (): boolean | null => asked?.taken ?? null

const real = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
real.on('exit', (code) => process.exit(code ?? 1))
const waiting = new Map<string | number, (line: string) => void>()
const listing = new Set<string | number>()
const say = (line: string) => { process.stdout.write(`${line}\n`) }

readline.createInterface({ input: real.stdout }).on('line', (line) => {
  const { id } = Request.parse(JSON.parse(line))
  const take = id === undefined ? undefined : waiting.get(id)
  if (id !== undefined && take) { waiting.delete(id); take(line); return }
  if (id !== undefined && listing.delete(id)) {
    const listed = Listed.safeParse(JSON.parse(line))
    if (listed.success) keep({ kind: 'listed', tools: listed.data.result.tools.map((tool) => tool.name) })
  }
  say(line)
})

const used = new Map<string, number>()
function presetFor(tool: string): Preset | undefined {
  const presets = context.presets[tool] ?? []
  const nth = used.get(tool) ?? 0
  used.set(tool, nth + 1)
  return presets[Math.min(nth, presets.length - 1)]
}

async function call(line: string, id: string | number, params: unknown): Promise<void> {
  asked = null
  const answered = await new Promise<string>((resolve) => { waiting.set(id, resolve); real.stdin.write(`${line}\n`) })
  const { name, arguments: given = {} } = Call.parse(params)
  const read = Answered.safeParse(JSON.parse(answered))
  // Some tools never need core: theirs is accepted if they say so.
  const accepted = takenByCore() ?? (read.success && !read.data.result.isError)
  const preset = accepted ? presetFor(name) : undefined
  const text = preset === undefined ? null : typeof preset === 'string' ? preset : preset.refused
  keep({ kind: 'call', at: Date.now(), tool: name, args: given, accepted, answer: text ?? (read.success ? read.data.result.content.map((each) => each.text ?? `[${each.type}]`).join('\n') : answered) })
  say(text === null ? answered : JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: typeof preset === 'object' } }))
}

// One call at a time, so that what reached core is known to be this one's.
let last: Promise<void> = Promise.resolve()
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const { id, method, params } = Request.parse(JSON.parse(line))
  if (method === 'tools/call' && id !== undefined) {
    last = last.then(() => call(line, id, params)).catch((error: unknown) => {
      say(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } }))
    })
    return
  }
  if (method === 'tools/list' && id !== undefined) listing.add(id)
  real.stdin.write(`${line}\n`)
}).on('close', () => real.stdin.end())
