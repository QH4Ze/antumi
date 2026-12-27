import { readdir, readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { orcaYamlSetup, t3FileSetup, t3ScriptsSetup } from './project-config-suggest'
import { openTranscriptDb } from './sqlite-transcripts'
import { parseJson } from './usage-source'

// Apps that run agents in worktrees, as their own files tell of them. The formats are theirs and
// change without notice: each reader takes what it recognizes and names the files it could not read.

export type FoundProject = { path: string; name: string; usedAt: number; setup: string | null }
export type FoundWorkbench = { projects: FoundProject[]; remote: number; unread: string[] }
export type WorkbenchSource = {
  id: string
  name: string
  directory: string
  // What its setup scripts are given and Antumi's are not.
  variables: RegExp
  // Whether it keeps anything there: an uninstalled app may leave its folder behind.
  present(): Promise<boolean>
  read(): Promise<FoundWorkbench>
}
type Where = { env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform }

const MAX_FILE_BYTES = 64 * 1024 * 1024

const isFile = async (file: string) => (await stat(file).catch(() => null))?.isFile() ?? false
const anyFile = async (files: readonly string[]) => (await Promise.all(files.map(isFile))).includes(true)
async function readText(file: string): Promise<string | null> {
  const info = await stat(file).catch(() => null)
  return info?.isFile() && info.size <= MAX_FILE_BYTES ? readFile(file, 'utf8').catch(() => null) : null
}

// Merely opening a WAL database read-only makes -wal and -shm files beside it. With no -wal there,
// nobody has it open and it is all in the one file, so it is read as immutable, leaving nothing.
async function readDatabase<T>(file: string, read: (db: DatabaseSync) => T): Promise<T> {
  const url = pathToFileURL(file)
  url.searchParams.set('immutable', '1')
  const db = await isFile(`${file}-wal`) ? openTranscriptDb(file) : new DatabaseSync(url, { readOnly: true })
  try {
    return read(db)
  } finally {
    db.close()
  }
}

const OrcaRepo = z.object({
  path: z.string(),
  displayName: z.string().catch(''),
  addedAt: z.number().catch(0),
  connectionId: z.string().nullish().catch(null),
  executionHostId: z.string().nullish().catch(null),
  hookSettings: z.object({
    commandSourcePolicy: z.string().optional().catch(undefined),
    scripts: z.object({ setup: z.string().catch('') }).optional().catch(undefined)
  }).nullish().catch(null)
})
type OrcaRepo = z.infer<typeof OrcaRepo>

// Its setup is the user's local one, the project's orca.yaml, or both, by the project's policy.
async function orcaSetup(repo: OrcaRepo): Promise<string | null> {
  const local = repo.hookSettings?.scripts?.setup.trim() || null
  const policy = repo.hookSettings?.commandSourcePolicy ?? (local ? 'local-only' : 'shared-only')
  const shared = policy === 'local-only' ? null : orcaYamlSetup(await readText(path.join(repo.path, 'orca.yaml')))
  return [shared, policy === 'shared-only' ? null : local].filter(Boolean).join('\n') || null
}

function orca({ env = process.env, home = os.homedir(), platform = process.platform }: Where): WorkbenchSource {
  const data = platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : platform === 'win32' ? env.APPDATA || path.join(home, 'AppData', 'Roaming') : env.XDG_CONFIG_HOME || path.join(home, '.config')
  const directory = path.join(data, 'orca')
  // The database took over from the JSON file, which stays behind it out of date.
  const repos = async (folder: string): Promise<unknown> => {
    const database = path.join(folder, 'profile-state.db')
    if (await isFile(database)) {
      const row = await readDatabase(database, (db) => db.prepare("SELECT payload FROM profile_state_documents WHERE domain = 'repos'").get())
      return row ? JSON.parse(z.object({ payload: z.string() }).parse(row).payload) : []
    }
    const file = path.join(folder, 'orca-data.json')
    if (!await isFile(file)) return []
    return z.object({ repos: z.unknown().optional() }).parse(parseJson(await readText(file) ?? '')).repos ?? []
  }
  // Before it had profiles it kept the one file at the top.
  const folders = async (): Promise<string[]> => {
    const profiles = (await readdir(path.join(directory, 'profiles'), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory())
    return profiles.length > 0 ? profiles.map((entry) => path.join(directory, 'profiles', entry.name)) : [directory]
  }
  return {
    id: 'orca', name: 'Orca', directory, variables: /\b(?:ORCA|CONDUCTOR)_[A-Z_]+/g,
    present: async () => anyFile((await folders()).flatMap((folder) => [path.join(folder, 'profile-state.db'), path.join(folder, 'orca-data.json')])),
    async read() {
      const found: FoundWorkbench = { projects: [], remote: 0, unread: [] }
      for (const folder of await folders()) {
        try {
          for (const raw of z.array(z.unknown()).parse(await repos(folder))) {
            const repo = OrcaRepo.safeParse(raw).data
            if (!repo) continue
            if (repo.connectionId || (repo.executionHostId && repo.executionHostId !== 'local')) found.remote++
            else found.projects.push({ path: repo.path, name: repo.displayName, usedAt: repo.addedAt, setup: await orcaSetup(repo) })
          }
        } catch {
          found.unread.push(folder)
        }
      }
      return found
    }
  }
}

const T3Project = z.object({
  title: z.string().catch(''),
  workspace_root: z.string(),
  scripts_json: z.string().nullish().catch(null),
  updated_at: z.string().catch(''),
  deleted_at: z.string().nullish().catch(null)
})

function t3code({ env = process.env, home = os.homedir() }: Where): WorkbenchSource {
  const directory = path.join(env.T3CODE_HOME || path.join(home, '.t3'), 'userdata')
  // The first is the current database; the other is what it was copied from.
  const databases = [path.join(directory, 'statev2.sqlite'), path.join(directory, 'state.sqlite')]
  return {
    id: 't3code', name: 'T3 Code', directory, variables: /\bT3CODE_[A-Z_]+/g,
    present: () => anyFile(databases),
    async read() {
      const found: FoundWorkbench = { projects: [], remote: 0, unread: [] }
      for (const database of databases) {
        if (!await isFile(database)) continue
        try {
          const rows = await readDatabase(database, (db) => db.prepare('SELECT * FROM projection_projects').all())
          for (const raw of rows) {
            const row = T3Project.safeParse(raw).data
            if (!row || row.deleted_at) continue
            const setup = t3ScriptsSetup(parseJson(row.scripts_json ?? '')) ?? t3FileSetup(await readText(path.join(row.workspace_root, 't3.json')))
            found.projects.push({ path: row.workspace_root, name: row.title, usedAt: Date.parse(row.updated_at) || 0, setup })
          }
        } catch {
          found.unread.push(database)
        }
        break
      }
      return found
    }
  }
}

export function workbenchSources(where: Where = {}): WorkbenchSource[] {
  return [orca(where), t3code(where)]
}
