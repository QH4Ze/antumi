import { fileURLToPath } from 'node:url'
import type { AgentCommand } from './agent-command'

export type CloudBridgeKind = 'claude' | 'codex' | 'antigravity'

export type CloudBridgeConfig = {
  kind: CloudBridgeKind
  executable: string
  environmentId?: string | null
  resume?: string | null
  model?: string | null
  effort?: string | null
  permissionMode?: string | null
  allowBypass?: boolean
  instructions?: string | null
}

export const CLOUD_BRIDGE_CONFIG_ENV = 'ANTUMI_CLOUD_BRIDGE_CONFIG'

export function cloudBridgeCommand(config: CloudBridgeConfig, extraEnv?: Record<string, string>, unsetEnv?: readonly string[]): AgentCommand {
  const baseEnv: Record<string, string> = {
    ...(extraEnv ?? {}),
    [CLOUD_BRIDGE_CONFIG_ENV]: JSON.stringify(config)
  }
  if (!import.meta.url.endsWith('.ts')) {
    return {
      command: process.execPath,
      args: [fileURLToPath(new URL('./cloud-bridge.mjs', import.meta.url))],
      env: { ...baseEnv, ELECTRON_RUN_AS_NODE: '1' },
      ...(unsetEnv?.length ? { unsetEnv } : {})
    }
  }
  const loader = new URL('../node_modules/tsx/dist/loader.mjs', import.meta.url).href
  return {
    command: process.execPath,
    args: ['--import', loader, fileURLToPath(new URL('./cloud-bridge-main.ts', import.meta.url))],
    env: baseEnv,
    ...(unsetEnv?.length ? { unsetEnv } : {})
  }
}
