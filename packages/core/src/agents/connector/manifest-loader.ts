import { readdirSync, readFileSync } from 'node:fs'
import { access, constants } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseAdapterManifest, type ConnectorProblem, type LoadedAdapterManifest } from '@antumi/protocol'
import { antumiHome } from '@antumi/protocol/node'
import { findOnPath } from '../../find-on-path'

// One folder per connector: its manifest.json, and its icon and bridge if it has them.
export function adaptersDir(home: string = antumiHome()): string {
  return path.join(home, 'adapters')
}

export type AdapterLoadResult = { manifests: LoadedAdapterManifest[]; problems: ConnectorProblem[] }

// In name order, so which of two folders with the same id counts does not change between runs.
// Synchronous: a handful of small files, read as a conversation starts.
export function loadConnectorManifests(dir: string = adaptersDir()): AdapterLoadResult {
  const manifests: LoadedAdapterManifest[] = []
  const problems: ConnectorProblem[] = []
  const seen = new Map<string, string>()
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) problems.push({ dir, error: error instanceof Error ? error.message : String(error) })
    return { manifests, problems }
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const folder = path.join(dir, entry.name)
    let text: string
    try {
      text = readFileSync(path.join(folder, 'manifest.json'), 'utf8')
    } catch (error) {
      const absent = error instanceof Error && 'code' in error && error.code === 'ENOENT'
      problems.push({ dir: folder, error: absent ? 'no manifest.json in this folder' : error instanceof Error ? error.message : String(error) })
      continue
    }
    const parsed = parseAdapterManifest(text)
    if (!parsed.ok) {
      problems.push({ dir: folder, error: parsed.error })
      continue
    }
    const holder = seen.get(parsed.manifest.id)
    if (holder !== undefined) {
      problems.push({ dir: folder, error: `id '${parsed.manifest.id}' is already taken by ${holder}` })
      continue
    }
    seen.set(parsed.manifest.id, folder)
    manifests.push({ manifest: parsed.manifest, dir: folder })
  }
  return { manifests, problems }
}

// The connector a conversation runs. One that recorded none can only mean the only one there is.
export function manifestFor(manifests: readonly LoadedAdapterManifest[], backend: string | null | undefined): LoadedAdapterManifest | null {
  if (backend) return manifests.find((each) => each.manifest.id === backend) ?? null
  return manifests.length === 1 ? manifests[0]! : null
}

const home = (entry: string): string => /^~[\\/]/.test(entry) ? path.join(os.homedir(), entry.slice(2)) : entry
const inFolder = (entry: string): boolean => /^\.\.?[\\/]/.test(entry)

// A command that is a relative path is the connector's own file. An argument is only where it says
// so with ./ or ../: a slash alone is as likely a package (@scope/name), a model or a URL.
function resolveCommand(entry: string, dir: string): string {
  const expanded = home(entry)
  return inFolder(expanded) || /[\\/]/.test(expanded) ? path.resolve(dir, expanded) : expanded
}

export function resolveConnectorArgv(command: { argv: readonly string[] }, dir: string): { command: string; args: string[] } {
  const [head = '', ...rest] = command.argv
  return { command: resolveCommand(head, dir), args: rest.map((entry) => inFolder(entry) ? path.resolve(dir, entry) : home(entry)) }
}

// Where the agent itself is on this computer, or null: what the manifest says to look for, else the
// command it starts.
export async function findConnectorCommand({ manifest, dir }: LoadedAdapterManifest, pathEnv: string, platform: NodeJS.Platform): Promise<string | null> {
  for (const name of manifest.detect?.commands ?? manifest.command.argv.slice(0, 1)) {
    const command = resolveCommand(name, dir)
    const found = path.isAbsolute(command) ? await findFile(command, platform) : await findOnPath(command, pathEnv, platform)
    if (found) return found
  }
  return null
}

// On Windows a command is usually written without its extension.
async function findFile(file: string, platform: NodeJS.Platform): Promise<string | null> {
  if (await access(file, platform === 'win32' ? constants.F_OK : constants.X_OK).then(() => true, () => false)) return file
  return platform === 'win32' ? findOnPath(path.basename(file), path.dirname(file), platform) : null
}

export function connectorIconPath(loaded: LoadedAdapterManifest): string | null {
  return loaded.manifest.icon ? path.join(loaded.dir, loaded.manifest.icon) : null
}
