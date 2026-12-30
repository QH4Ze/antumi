import { z } from 'zod'
import { DirectoryEntry } from './files'

export const ExecutionEnvironmentKind = z.enum(['local', 'cloud', 'ssh'])
export type ExecutionEnvironmentKind = z.infer<typeof ExecutionEnvironmentKind>

export function validCloudEnvironmentId(id: string): boolean {
  return id.length > 0 && id.length <= 200 && !id.startsWith('-') && !/[\x00-\x1f\x7f]/.test(id)
}

export const CloudEnvironmentId = z.string().trim().min(1).max(200).refine(validCloudEnvironmentId, {
  message: 'invalid cloud environment id'
})

export const ExecutionEnvironment = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local') }),
  z.object({
    kind: z.literal('cloud'),
    environmentId: CloudEnvironmentId.nullable().optional(),
    environmentLabel: z.string().trim().min(1).max(200).optional()
  }),
  z.object({
    kind: z.literal('ssh'),
    host: z.string().trim().min(1).max(255),
    hostLabel: z.string().trim().min(1).max(120).optional(),
    remotePath: z.string().trim().min(1).max(1000).optional()
  })
])
export type ExecutionEnvironment = z.infer<typeof ExecutionEnvironment>

export const SshHostEntry = z.object({
  host: z.string().trim().min(1).max(255),
  label: z.string().trim().min(1).max(120).optional(),
  source: z.enum(['saved', 'ssh-config']),
  defaultPath: z.string().trim().min(1).max(1000).optional(),
  hostname: z.string().trim().min(1).max(255).optional(),
  user: z.string().trim().min(1).max(120).optional(),
  port: z.number().int().positive().max(65535).optional()
})
export type SshHostEntry = z.infer<typeof SshHostEntry>

export const SshHostsResult = z.object({
  sshAvailable: z.boolean(),
  hosts: z.array(SshHostEntry)
})
export type SshHostsResult = z.infer<typeof SshHostsResult>

export const SshTestResult = z.object({
  ok: z.boolean(),
  home: z.string().optional(),
  agentFound: z.boolean().optional(),
  error: z.string().optional()
})
export type SshTestResult = z.infer<typeof SshTestResult>

export const SshDirListing = z.object({
  path: z.string(),
  entries: z.array(DirectoryEntry),
  truncated: z.boolean()
})
export type SshDirListing = z.infer<typeof SshDirListing>

export const CloudEnvironmentItem = z.object({
  id: z.string().nullable(),
  label: z.string().trim().min(1).max(200),
  description: z.string().trim().max(400).optional(),
  source: z.enum(['default', 'discovered', 'saved'])
})
export type CloudEnvironmentItem = z.infer<typeof CloudEnvironmentItem>

export const CloudEnvironmentsResult = z.object({
  items: z.array(CloudEnvironmentItem)
})
export type CloudEnvironmentsResult = z.infer<typeof CloudEnvironmentsResult>

export function executionEnvironmentKind(env?: ExecutionEnvironment | null): ExecutionEnvironmentKind {
  return env?.kind ?? 'local'
}

export function isLocalEnvironment(env?: ExecutionEnvironment | null): boolean {
  return executionEnvironmentKind(env) === 'local'
}
