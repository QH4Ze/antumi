import { needsTheUser, type RemoteBackend, type SshBackendProblem, type SshStartupStage } from '../../shared/backend-location'
import type { BackendElsewhere, BackendFiles } from '../linux-backend/backend-elsewhere'
import { BackendLink } from '../linux-backend/backend-link'
import type { RemotePlatform } from '../linux-backend/bundled-archive'
import type { LinuxBackendArchive } from '../linux-backend/linux-backend'
import type { FetchNode } from '../linux-backend/managed-node'
import { BackendSession, type BackendSessionParts } from '../linux-backend/backend-session'
import { connectionProblem, ensureSshBackend, replaceOldSshDaemon, sshCoreEndpoint, sshTarget, type SshBackendPlace } from './ssh-backend'
import { withoutClosingNoise, type SshHost } from './ssh-command'
import { sshFiles } from './ssh-files'

// The app's side of a backend on an SSH host. Its paths are the server's, which nothing on this
// machine opens: what a path would be used for here goes through core instead (docs/REMOTE.md 路径和文件).

export type SshSessionOptions = {
  destination: string
  version: string
  archive(platform: RemotePlatform): Promise<LinuxBackendArchive | null>
  host: SshHost
  fetchNode?: FetchNode | null
  allowSharedStorage?: boolean
  log?: (line: string) => void
  report?: (stage: SshStartupStage) => void
  reportProblem?: (problem: SshBackendProblem) => void
  reportTunnelError?: (detail: string | null) => void
  reportLink?: (up: boolean) => void
  // It was up, and an attempt to reach it again failed.
  reportLost?: (problem: SshBackendProblem) => void
}

export type SshSessionParts = BackendSessionParts<SshSessionOptions, SshBackendPlace, SshBackendProblem>

// Longer than the tunnel's own default: where connections are not shared (Windows) the helper logs in
// anew, which some servers take over 15 seconds for. One that cannot be reached at all fails sooner,
// by ssh's ConnectTimeout.
const TUNNEL_ANSWER_MS = 45_000

// Why the tunnel did not come up: ssh's own word where it was ssh that failed (exit 255), else what
// was said there and what this side saw, as a warning of ssh's alone would not explain it.
export function tunnelProblem({ code, stderr, error }: { code: number | null; stderr: string; error: string }): SshBackendProblem {
  if (error.includes('ssh-not-found')) return { kind: 'ssh-unavailable' }
  const words = withoutClosingNoise(stderr)
  if (code === 255 && words.trim()) return connectionProblem({ code, stdout: '', stderr: words, timedOut: false })
  const waited = /no first line within (\d+) ms/.exec(error)?.[1]
  const seen = waited ? `timed out: the server did not answer within ${Math.round(Number(waited) / 1000)} seconds` : error
  return { kind: 'ssh-unreachable', detail: [words.trim(), seen].filter(Boolean).join('\n') }
}

function realParts({ host, reportProblem, reportTunnelError, reportLink, reportLost }: SshSessionOptions): SshSessionParts {
  const onRefused = (refusal: Parameters<typeof tunnelProblem>[0]) => {
    const problem = tunnelProblem(refusal)
    if (needsTheUser(problem)) reportProblem?.(problem)
    reportLost?.(problem)
  }
  return {
    async ensure(options, stop) {
      const result = await ensureSshBackend({ ...options, stop }).catch((error: unknown) => ({
        ok: false as const, problem: { kind: 'start' as const, detail: String(error) }
      }))
      if (!result.ok && !stop.aborted) options.reportProblem?.(result.problem)
      return result
    },
    coreEndpoint: (place) => sshCoreEndpoint(host, place),
    replaceDaemon: (place, version) => replaceOldSshDaemon(host, place, version),
    link: (place, log) => new BackendLink(sshTarget(host, place.destination), place, { label: 'ssh', connects: true, answerMs: TUNNEL_ANSWER_MS, onRefused, ...(log ? { log } : {}), ...(reportTunnelError ? { onError: reportTunnelError } : {}), ...(reportLink ? { onLink: reportLink } : {}) }),
    ...(reportLost ? { lost: reportLost } : {}),
    now: () => Date.now()
  }
}

export class SshSession extends BackendSession<SshSessionOptions, SshBackendPlace, SshBackendProblem> implements BackendElsewhere {
  private readonly serverFiles: BackendFiles

  constructor(options: SshSessionOptions, parts: SshSessionParts = realParts(options)) {
    super(options, parts)
    this.serverFiles = sshFiles(options.host, options.destination, () => this.place?.home ?? null)
  }

  get where(): RemoteBackend {
    return { kind: 'ssh', host: this.options.destination }
  }

  // No path of this machine's is one the server reads, nor the other way round.
  toBackendPath(_local: string): null {
    return null
  }

  fromBackendPath(_path: string): null {
    return null
  }

  dialogStart(): undefined {
    return undefined
  }

  // Nothing here reaches the server's network but through this.
  override async socksPort(): Promise<number> {
    const port = await super.socksPort()
    if (port === null) throw new Error('the tunnel to the server has no proxy')
    return port
  }

  files(): BackendFiles {
    return this.serverFiles
  }
}
