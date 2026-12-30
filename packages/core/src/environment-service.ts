import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  agentCloudEnvironment,
  agentDescriptor,
  validCloudEnvironmentId,
  type AgentKind,
  type CloudEnvironmentItem,
  type CloudEnvironmentsResult,
  type DirectoryEntry,
  type SshDirListing,
  type SshHostEntry,
  type SshHostsResult,
  type SshTestResult
} from '@antumi/protocol'
import { nodeSshHost, runOverSsh, sshExecutable, validSshDestination, type SshHost } from '@antumi/protocol/node'
import { Rejection } from './rejection'
import { readSshConfigHosts } from './ssh-config-reader'

const MAX_SAVED_HOSTS = 50
const MAX_SAVED_CLOUD_ENVS = 50
const MAX_SSH_DIR_ENTRIES = 2000
const SSH_OP_TIMEOUT_MS = 10_000

const SavedSshHostRecord = z.object({
  host: z.string().trim().min(1).max(255),
  label: z.string().trim().min(1).max(120).optional(),
  defaultPath: z.string().trim().min(1).max(1000).optional()
})
type SavedSshHostRecord = z.infer<typeof SavedSshHostRecord>

const SavedCloudEnvRecord = z.object({
  id: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(200)
})
type SavedCloudEnvRecord = z.infer<typeof SavedCloudEnvRecord>

const SavedCloudStore = z.record(z.string(), z.array(SavedCloudEnvRecord))

const LIST_DIR_SCRIPT = `
TARGET="$1"
if [ -z "$TARGET" ] || [ "$TARGET" = "~" ]; then
  TARGET="$HOME"
elif [ "\${TARGET#~/}" != "$TARGET" ]; then
  TARGET="$HOME/\${TARGET#~/}"
fi
RESOLVED=$(cd -- "$TARGET" 2>/dev/null && pwd -P) || exit 2
printf 'PATH\\t%s\\n' "$RESOLVED"
COUNT=0
for ENTRY in "$RESOLVED"/.* "$RESOLVED"/*; do
  NAME=\${ENTRY##*/}
  [ "$NAME" = "." ] || [ "$NAME" = ".." ] && continue
  [ -e "$ENTRY" ] || [ -L "$ENTRY" ] || continue
  if [ "$COUNT" -ge ${MAX_SSH_DIR_ENTRIES} ]; then
    printf 'TRUNCATED\\n'
    break
  fi
  LINK=0
  [ -L "$ENTRY" ] && LINK=1
  if [ -d "$ENTRY" ]; then KIND=directory
  elif [ -f "$ENTRY" ]; then KIND=file
  else KIND=other
  fi
  printf 'ENTRY\\t%s\\t%s\\t%s\\n' "$KIND" "$LINK" "$NAME"
  COUNT=$((COUNT + 1))
done
`

const TEST_HOST_SCRIPT = `
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.nvm/current/bin"
printf 'HOME\\t%s\\n' "$HOME"
if [ -n "$1" ]; then
  if command -v "$1" >/dev/null 2>&1; then
    printf 'AGENT\\t1\\n'
  else
    printf 'AGENT\\t0\\n'
  fi
fi
`

async function writeAtomicJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  await rename(temp, file)
}

export type ExecutionEnvironmentServiceOptions = {
  sshHostsFile: string
  cloudEnvironmentsFile: string
  sshControlDir?: string | null
  sshHost?: SshHost
  sshConfigPath?: string
}

export class ExecutionEnvironmentService {
  readonly sshHost: SshHost

  constructor(private readonly options: ExecutionEnvironmentServiceOptions) {
    this.sshHost = options.sshHost ?? nodeSshHost(options.sshControlDir ?? null)
  }

  private async readSavedSshHosts(): Promise<SavedSshHostRecord[]> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.options.sshHostsFile, 'utf8'))
      if (!Array.isArray(raw)) return []
      const seen = new Set<string>()
      const hosts: SavedSshHostRecord[] = []
      for (const item of raw) {
        const parsed = SavedSshHostRecord.safeParse(item)
        if (!parsed.success || !validSshDestination(parsed.data.host) || seen.has(parsed.data.host)) continue
        seen.add(parsed.data.host)
        hosts.push(parsed.data)
      }
      return hosts.slice(0, MAX_SAVED_HOSTS)
    } catch {
      return []
    }
  }

  private async readSavedCloudMap(): Promise<Record<string, SavedCloudEnvRecord[]>> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.options.cloudEnvironmentsFile, 'utf8'))
      const parsed = SavedCloudStore.safeParse(raw)
      return parsed.success ? parsed.data : {}
    } catch {
      return {}
    }
  }

  async sshHosts(): Promise<SshHostsResult> {
    const [saved, fromConfig] = await Promise.all([
      this.readSavedSshHosts(),
      readSshConfigHosts(this.options.sshConfigPath)
    ])
    const configByHost = new Map(fromConfig.map((entry) => [entry.host, entry]))
    const merged: SshHostEntry[] = []
    const seen = new Set<string>()
    for (const item of saved) {
      seen.add(item.host)
      const extra = configByHost.get(item.host)
      merged.push({
        host: item.host,
        source: 'saved',
        ...(item.label ? { label: item.label } : {}),
        ...(item.defaultPath ? { defaultPath: item.defaultPath } : {}),
        ...(extra?.hostname ? { hostname: extra.hostname } : {}),
        ...(extra?.user ? { user: extra.user } : {}),
        ...(extra?.port ? { port: extra.port } : {})
      })
    }
    for (const item of fromConfig) {
      if (seen.has(item.host)) continue
      merged.push(item)
    }
    return { sshAvailable: sshExecutable(this.sshHost) !== null, hosts: merged }
  }

  async saveSshHost(input: { host: string; label?: string; defaultPath?: string }): Promise<SshHostEntry> {
    const host = input.host.trim()
    if (!validSshDestination(host)) throw new Rejection('invalid-params', 'SSH 主机格式无效')
    const saved = await this.readSavedSshHosts()
    const record: SavedSshHostRecord = {
      host,
      ...(input.label?.trim() ? { label: input.label.trim() } : {}),
      ...(input.defaultPath?.trim() ? { defaultPath: input.defaultPath.trim() } : {})
    }
    const next = [record, ...saved.filter((entry) => entry.host !== host)].slice(0, MAX_SAVED_HOSTS)
    await writeAtomicJson(this.options.sshHostsFile, next)
    return { ...record, source: 'saved' }
  }

  async removeSshHost(host: string): Promise<{ removed: boolean }> {
    const saved = await this.readSavedSshHosts()
    const next = saved.filter((entry) => entry.host !== host)
    if (next.length === saved.length) return { removed: false }
    await writeAtomicJson(this.options.sshHostsFile, next)
    return { removed: true }
  }

  async testSshHost(host: string, agent?: AgentKind): Promise<SshTestResult> {
    const trimmed = host.trim()
    if (!validSshDestination(trimmed)) return { ok: false, error: 'SSH 主机格式无效' }
    if (!sshExecutable(this.sshHost)) return { ok: false, error: '当前系统未检测到 ssh 客户端' }
    const cli = agent ? agentDescriptor(agent).cli : ''
    const result = await runOverSsh(this.sshHost, trimmed, ['/bin/sh', '-c', TEST_HOST_SCRIPT, 'antumi-test', cli], { timeoutMs: SSH_OP_TIMEOUT_MS })
    if (result.timedOut) return { ok: false, error: 'SSH 连接超时' }
    if (result.code !== 0) return { ok: false, error: result.stderr.trim() || `SSH 退出码 ${result.code ?? 'unknown'}` }
    let home: string | undefined
    let agentFound: boolean | undefined
    for (const line of result.stdout.split(/\r?\n/)) {
      if (line.startsWith('HOME\t')) home = line.slice(5).trim() || undefined
      else if (line.startsWith('AGENT\t')) agentFound = line.slice(6).trim() === '1'
    }
    return { ok: true, ...(home ? { home } : {}), ...(agentFound !== undefined ? { agentFound } : {}) }
  }

  async resolveSshHome(host: string): Promise<string | null> {
    const probed = await this.testSshHost(host)
    return probed.ok ? (probed.home ?? null) : null
  }

  async listSshDir(host: string, targetPath?: string): Promise<SshDirListing> {
    const trimmed = host.trim()
    if (!validSshDestination(trimmed)) throw new Rejection('invalid-params', 'SSH 主机格式无效')
    if (!sshExecutable(this.sshHost)) throw new Rejection('ssh-unavailable', '当前系统未检测到 ssh 客户端')
    const result = await runOverSsh(this.sshHost, trimmed, ['/bin/sh', '-c', LIST_DIR_SCRIPT, 'antumi-ls', targetPath?.trim() || '~'], { timeoutMs: SSH_OP_TIMEOUT_MS })
    if (result.timedOut) throw new Rejection('ssh-timeout', '读取远端目录超时')
    if (result.code !== 0) {
      throw new Rejection('ssh-list-failed', result.code === 2 ? '远端目录不存在或无权访问' : (result.stderr.trim() || '读取远端目录失败'))
    }
    let resolved = targetPath?.trim() || '/'
    let truncated = false
    const entries: DirectoryEntry[] = []
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!line) continue
      if (line.startsWith('PATH\t')) {
        resolved = line.slice(5)
      } else if (line === 'TRUNCATED') {
        truncated = true
      } else if (line.startsWith('ENTRY\t')) {
        const [, kind, link, ...rest] = line.split('\t')
        const name = rest.join('\t')
        if (!name || (kind !== 'file' && kind !== 'directory' && kind !== 'other')) continue
        const full = resolved === '/' ? `/${name}` : `${resolved.replace(/\/+$/, '')}/${name}`
        entries.push({ name, path: full, kind, symlink: link === '1' })
      }
    }
    entries.sort((a, b) => (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1) || a.name.localeCompare(b.name))
    return { path: resolved, entries, truncated }
  }

  async cloudEnvironments(agent: AgentKind): Promise<CloudEnvironmentsResult> {
    const cloud = agentCloudEnvironment(agent)
    if (!cloud) return { items: [] }
    const savedMap = await this.readSavedCloudMap()
    const saved = savedMap[agent] ?? []
    const defaultItem: CloudEnvironmentItem = {
      id: null,
      label: cloud.targetKind === 'project' ? '默认远程项目' : '默认环境',
      source: 'default'
    }
    return {
      items: [
        defaultItem,
        ...saved.map((item): CloudEnvironmentItem => ({
          id: item.id,
          label: item.label,
          ...(item.label !== item.id ? { description: item.id } : {}),
          source: 'saved'
        }))
      ]
    }
  }

  async saveCloudEnvironment(input: { agent: AgentKind; id: string; label?: string }): Promise<CloudEnvironmentItem> {
    if (!agentCloudEnvironment(input.agent)) throw new Rejection('invalid-params', '当前 Agent 不支持云端环境')
    const id = input.id.trim()
    if (!validCloudEnvironmentId(id)) throw new Rejection('invalid-params', '环境 ID 格式无效（不能以 - 开头或包含控制字符）')
    const label = input.label?.trim() || id
    const map = await this.readSavedCloudMap()
    const existing = map[input.agent] ?? []
    map[input.agent] = [{ id, label }, ...existing.filter((item) => item.id !== id)].slice(0, MAX_SAVED_CLOUD_ENVS)
    await writeAtomicJson(this.options.cloudEnvironmentsFile, map)
    return { id, label, ...(label !== id ? { description: id } : {}), source: 'saved' }
  }

  async removeCloudEnvironment(agent: AgentKind, id: string): Promise<{ removed: boolean }> {
    const map = await this.readSavedCloudMap()
    const existing = map[agent] ?? []
    const next = existing.filter((item) => item.id !== id)
    if (next.length === existing.length) return { removed: false }
    map[agent] = next
    await writeAtomicJson(this.options.cloudEnvironmentsFile, map)
    return { removed: true }
  }
}
