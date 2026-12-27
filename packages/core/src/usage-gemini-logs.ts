import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { UsageEvent } from '@antumi/protocol'
import { findFiles } from './agent-transcripts'
import { openTranscriptDb } from './sqlite-transcripts'
import { fingerprint, usageEvent, type ParserState } from './usage-events'

// Gemini CLI and Antigravity both keep their logs under ~/.gemini.
export type UsageLog = { file: string; seed(): Promise<Partial<ParserState>> }

const count = z.number().int().nonnegative().nullish().transform((value) => value ?? 0)
const GeminiMessage = z.looseObject({
  id: z.string().optional(), type: z.enum(['gemini', 'assistant']), timestamp: z.string(), model: z.string().nullish(),
  tokens: z.object({ input: count, output: count, cached: count, thoughts: count, tool: count })
})
const GeminiRow = z.looseObject({ sessionId: z.string().optional(), directories: z.array(z.string()).optional(), messages: z.array(z.unknown()).optional(),
  $set: z.looseObject({ messages: z.array(z.unknown()).optional() }).optional() })

// A line of a .jsonl session, or a whole .json one. A message taken back by a rewind was paid for all the same.
export function parseGeminiUsage(value: unknown, state: ParserState): UsageEvent[] {
  const row = GeminiRow.safeParse(value).data
  if (!row) return []
  state.session ??= row.sessionId ?? null
  state.cwd ??= row.directories?.[0] ?? null
  return (row.$set?.messages ?? row.messages ?? [value]).flatMap((entry) => {
    const message = GeminiMessage.safeParse(entry).data
    const at = Date.parse(message?.timestamp ?? '')
    if (!message || !Number.isFinite(at)) return []
    // The prompt's count holds what the cache served, but not the results of Google's own tools.
    const { cached, thoughts, tool } = message.tokens
    const input = message.tokens.input + tool, output = message.tokens.output + thoughts
    if (input + output === 0) return []
    return [usageEvent('gemini', message.id ?? fingerprint(`${state.session}/${message.timestamp}`), at, { ...state, model: message.model ?? null },
      { input, output, cacheRead: Math.min(cached, input), cacheWrite: 0, cacheWrite1h: 0, requestInputs: [input] })]
  })
}

const folders = async (dir: string) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((entry) => !entry.isFile()).map((entry) => entry.name).sort()

const Projects = z.object({ projects: z.record(z.string(), z.unknown()) })
async function geminiCwd(home: string, project: string): Promise<string | null> {
  const root = (await readFile(path.join(home, 'tmp', project, '.project_root'), 'utf8').catch(() => '')).trim()
  if (root) return root
  try {
    const { projects } = Projects.parse(JSON.parse(await readFile(path.join(home, 'projects.json'), 'utf8')))
    return Object.entries(projects).find(([, name]) => name === project)?.[0] ?? null
  } catch { return null }
}

export async function geminiLogs(home: string): Promise<UsageLog[]> {
  const logs: UsageLog[] = []
  for (const project of await folders(path.join(home, 'tmp'))) {
    const chats = path.join(home, 'tmp', project, 'chats')
    for (const { file } of await findFiles(chats, 1, (name) => /\.jsonl?$/.test(name))) {
      const parent = path.relative(chats, path.dirname(file))
      if (!parent && !path.basename(file).startsWith('session-')) continue
      // A subagent's log sits in a folder named after the session that called it. Under that
      // session, a turn Antumi recorded is weighed against all of its requests.
      logs.push({ file, seed: async () => ({ cwd: await geminiCwd(home, project), ...(parent ? { session: parent } : {}) }) })
    }
  }
  return logs
}

const AntigravityStep = z.looseObject({
  type: z.enum(['PLANNER_RESPONSE', 'CHECKPOINT', 'USER_INPUT']), created_at: z.string(), step_index: z.number().optional(), model: z.string().nullish(),
  input_tokens: count, output_tokens: count, cache_read_tokens: count, cache_write_tokens: count
})
export function parseAntigravityUsage(value: unknown, state: ParserState): UsageEvent[] {
  const step = AntigravityStep.safeParse(value).data
  const at = Date.parse(step?.created_at ?? '')
  if (!step || !Number.isFinite(at)) return []
  // Its input leaves out what the cache served and took.
  const input = step.input_tokens + step.cache_read_tokens + step.cache_write_tokens
  if (input + step.output_tokens === 0) return []
  state.model = step.model ?? state.model
  // The same step in another of its folders, or in the full transcript, is the same request.
  return [usageEvent('antigravity', `${state.session}/${step.step_index ?? step.created_at}`, at, state,
    { input, output: step.output_tokens, cacheRead: step.cache_read_tokens, cacheWrite: step.cache_write_tokens })]
}

const Workspace = z.object({ id: z.string(), uris: z.string() })
function antigravityWorkspaces(file: string): Map<string, string> {
  const found = new Map<string, string>()
  try {
    const db = openTranscriptDb(file)
    try {
      for (const raw of db.prepare('SELECT conversation_id AS id, workspace_uris AS uris FROM conversation_summaries').iterate()) {
        const row = Workspace.safeParse(raw).data
        if (!row) continue
        try {
          const uri = z.array(z.string()).parse(JSON.parse(row.uris))[0]
          if (uri) found.set(row.id, uri.startsWith('file:') ? fileURLToPath(uri) : uri)
        } catch { /* One conversation without a folder. */ }
      }
    } finally { db.close() }
  } catch { /* Not there, or laid out another way: the tokens stand without a folder. */ }
  return found
}

// Not the folders of the ACP servers Antumi starts: their turns are recorded as they run.
const ANTIGRAVITY_FOLDERS = ['antigravity', 'antigravity-cli', 'antigravity-ide']
export async function antigravityLogs(home: string): Promise<UsageLog[]> {
  const logs = new Map<string, UsageLog>()
  for (const folder of ANTIGRAVITY_FOLDERS) {
    const root = path.join(home, folder)
    let workspaces: Map<string, string> | undefined
    for (const session of await folders(path.join(root, 'brain'))) {
      if (logs.has(session)) continue
      const dir = path.join(root, 'brain', session, '.system_generated', 'logs')
      const names = await readdir(dir).catch((): string[] => [])
      const name = ['transcript.jsonl', 'transcript_full.jsonl'].find((each) => names.includes(each))
      if (name) logs.set(session, { file: path.join(dir, name), seed: async () => {
        workspaces ??= antigravityWorkspaces(path.join(root, 'conversation_summaries.db'))
        return { session, cwd: workspaces.get(session) ?? null }
      } })
    }
  }
  return [...logs.values()]
}
