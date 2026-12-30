import type { UiLocale } from '../localization'
import { AGENT_KINDS, type AgentKind } from '../agent'
import { ChatPermissionMode } from '../chat'
import type { ExecutionEnvironmentKind } from '../execution-environment'
import { DEFAULT_CHAT_IMAGES, UNMEASURED_CHAT_IMAGES } from '../attachments'
import type { AgentDescriptor, AgentModeText } from './agent-descriptor'
import { claude } from './claude'
import { codex } from './codex'
import { cursor } from './cursor'
import { opencode } from './opencode'
import { pi } from './pi'
import { dsh } from './dsh'
import { antigravity } from './antigravity'
import { zcode } from './zcode'
import { kimi } from './kimi'
import { gemini } from './gemini'
import { codebuddy } from './codebuddy'
import { codearts } from './codearts'
import { trae } from './trae'
import { omp } from './omp'
import { hermes } from './hermes'
import { mcode } from './mcode'
import { workbuddy } from './workbuddy'
import { qoder, qodercn } from './qoder'
import { kiro } from './kiro'
import { doubao } from './doubao'
import { raccoon } from './raccoon'
import { openclaw } from './openclaw'
import { penguin } from './penguin'

export type { AgentDescriptor, AgentModeText } from './agent-descriptor'
export { datedModel, modelPrice } from './model-prices'
export { CODEX_CHAT_COMMANDS } from './codex'

// One entry per agent kind: one left out fails to compile.
export const AGENT_DESCRIPTORS = { claude, codex, cursor, opencode, pi, dsh, antigravity, zcode, kimi, gemini, codebuddy, codearts, trae, omp, hermes, workbuddy, mcode, qoder, qodercn, kiro, doubao, raccoon, openclaw, penguin } satisfies Record<AgentKind, AgentDescriptor>

export const AGENT_READS = Object.values(AGENT_DESCRIPTORS).flatMap((agent) => agent.clientRead ? [agent.clientRead] : [])

export function agentDescriptor(kind: AgentKind, locale: UiLocale = 'zh-CN'): AgentDescriptor {
  const descriptor = AGENT_DESCRIPTORS[kind]
  return locale === 'en' ? { ...descriptor, ...descriptor.translations?.en } : descriptor
}

// Images one message to the agent may carry. features: those of the core that takes it, as one
// without chat-image-limits refuses more than the default whoever the agent is.
export function chatImageLimit(kind: AgentKind | null, features: readonly string[]): number {
  if (!kind || !features.includes('chat-image-limits')) return DEFAULT_CHAT_IMAGES
  return agentDescriptor(kind).capabilities.chatImages ?? UNMEASURED_CHAT_IMAGES
}

export function agentCliOwner(kind: AgentKind): AgentKind {
  return agentDescriptor(kind).cliOwner ?? kind
}

const cliUsers = new Map<AgentKind, readonly AgentKind[]>()
for (const kind of AGENT_KINDS) {
  const owner = agentCliOwner(kind)
  cliUsers.set(owner, [...(cliUsers.get(owner) ?? []), kind])
}

export function agentsUsingCli(kind: AgentKind): readonly AgentKind[] {
  return cliUsers.get(agentCliOwner(kind)) ?? [kind]
}

// A mode a stage reports, as the agent names it; undefined for one Antumi has no name for.
export function agentModeText(kind: AgentKind, mode: string, locale: UiLocale = 'zh-CN'): AgentModeText | undefined {
  const known = ChatPermissionMode.safeParse(mode)
  return known.success ? agentDescriptor(kind, locale).modes[known.data] : undefined
}

export function agentSupportsEnvironment(kind: AgentKind, envKind: ExecutionEnvironmentKind): boolean {
  if (envKind === 'local') return true
  const envs = AGENT_DESCRIPTORS[kind].environments
  return envKind === 'cloud' ? Boolean(envs?.cloud) : Boolean(envs?.ssh)
}

export function agentCloudEnvironment(kind: AgentKind) {
  return AGENT_DESCRIPTORS[kind].environments?.cloud ?? null
}
