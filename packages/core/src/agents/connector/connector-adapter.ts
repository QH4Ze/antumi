import { AUTO_BACKEND, type LoadedAdapterManifest } from '@antumi/protocol'
import type { AgentAdapter } from '../agent-adapter'
import type { AcpDialect } from '../acp/acp-dialect'
import { AcpDriver } from '../acp/acp-driver'
import type { AgentCommand } from '../../agent-command'
import { probeChatCatalog } from '../../chat-catalog'
import type { ChatStageOptions } from '../../chat-driver'
import { Rejection } from '../../rejection'
import { connectorInfo } from './connector-info'
import { adaptersDir, findConnectorCommand, loadConnectorManifests, manifestFor, resolveConnectorArgv } from './manifest-loader'

const connectorDialect = (loaded: LoadedAdapterManifest | null): AcpDialect => ({
  name: loaded?.manifest.label ?? '自定义智能体',
  idPrefix: 'connector',
  modes: loaded?.manifest.modeValues ?? {},
  signIn: { hint: loaded?.manifest.environment.signIn ?? '按它自己的说明登录' }
})

// 'ask' is every connector's start, and where it maps none, the name for leaving its own setting
// alone. Any other mode it does not map is refused before this (permissionModesFor).
function driverOptions(loaded: LoadedAdapterManifest | null, options: ChatStageOptions): ChatStageOptions {
  if (options.preferred?.permissionMode !== 'ask' || loaded?.manifest.modeValues.ask !== undefined) return options
  return { ...options, preferred: { ...options.preferred, permissionMode: undefined } }
}

const load = (backend: string | null | undefined): LoadedAdapterManifest | null => manifestFor(loadConnectorManifests().manifests, backend)

function commandOf({ manifest, dir }: LoadedAdapterManifest): AgentCommand {
  return { ...resolveConnectorArgv(manifest.command, dir), env: manifest.command.env, unsetEnv: manifest.command.unsetEnv }
}

// The user's choice in Settings → Agents, or null for auto; and those whose command the last check
// of the machine found, which auto prefers.
let chosen: string | null = null
let foundIds: ReadonlySet<string> = new Set()

// The one new conversations run on. A choice since removed counts as auto.
function active(manifests: readonly LoadedAdapterManifest[]): LoadedAdapterManifest | null {
  return manifests.find((each) => each.manifest.id === chosen) ?? manifests.find((each) => foundIds.has(each.manifest.id)) ?? manifests[0] ?? null
}

export const connector: AgentAdapter = {
  kind: 'connector',
  chooseBackend: (choice) => { chosen = choice === AUTO_BACKEND ? null : choice },
  resolveBackend: async () => active(loadConnectorManifests().manifests)?.manifest.id ?? null,
  createDriver: (stageId, options) => {
    const loaded = load(options.backend)
    return new AcpDriver(connectorDialect(loaded), stageId, driverOptions(loaded, options))
  },
  catalog: async (cwd) => {
    const loaded = active(loadConnectorManifests().manifests)
    if (!loaded) return null
    try {
      return await probeChatCatalog(
        new AcpDriver(connectorDialect(loaded), 'catalog', { cwd, extraDirs: [], resume: null, backend: loaded.manifest.id }, true),
        commandOf(loaded), cwd, undefined, 'connector'
      )
    } catch (error) {
      // An agent that lists no models runs on its own default: nothing to pick from, not a failure.
      if (error instanceof Rejection && error.reason === 'chat-catalog-empty') return null
      throw error
    }
  },
  // With no manifest nothing is started: prepare refuses first.
  command: (launch) => {
    const loaded = load(launch.backend)
    return loaded ? commandOf(loaded) : { command: 'antumi-connector', args: [] }
  },
  launch: {
    mcp: (server) => server,
    prepare: async (_stage, _mcp, { backend }) => {
      if (!load(backend)) throw new Rejection('connector-not-installed', `找不到接入${backend ? `「${backend}」` : ''}：把它的文件夹放回 ${adaptersDir()}，或在「设置 → 外部智能体」重新添加`)
      return {}
    },
    ready: async () => {}
  },
  permissionModes: ['ask'],
  permissionModesFor: (backend) => [...new Set(['ask', ...Object.keys(load(backend)?.manifest.modeValues ?? {})])],
  fallbackMode: 'ask',
  session: { preassignedId: false, folderBound: true, nativeFork: 'none' },
  startTimeoutMs: 60_000,
  mcpApproval: 'antumi',
  // Ready when the one new conversations run on is there. Another being installed does not help it,
  // but keeps the agent listed, where the user can pick that one instead.
  detect: async (pathEnv, platform) => {
    const { manifests, problems } = loadConnectorManifests()
    const paths = new Map(await Promise.all(manifests.map(async (each) => [each.manifest.id, await findConnectorCommand(each, pathEnv, platform)] as const)))
    foundIds = new Set([...paths].flatMap(([id, file]) => file ? [id] : []))
    const id = active(manifests)?.manifest.id
    const file = id ? paths.get(id) ?? null : null
    const state = file ? { status: 'ok' as const } : foundIds.size ? { status: 'unknown' as const, problem: 'probe-failed' as const } : { status: 'missing' as const }
    const connectors = await Promise.all(manifests.map((each) => connectorInfo(each, foundIds.has(each.manifest.id))))
    return {
      ...state, version: null, path: file, signedIn: null,
      added: { ...(connectors.length ? { connectors } : {}), ...(problems.length ? { connectorProblems: problems } : {}) },
      ...(id ? { runtime: { active: id, available: [...foundIds] } } : {})
    }
  },
  installation: () => null
}
