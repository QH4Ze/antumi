import type { AgentKind, ModelProvider, ProviderPlanUsage } from '@antumi/protocol'
import { fetchWithAgentProxy } from '../agent-proxy'
import { limitedProviderText, withProviderHeaders } from '../provider-request'
import { UsageFetchError, type UsageFailure } from '../usage-source'

// Reads one provider's plan with its key. Throws UsageFetchError: 'auth-expired' when the service
// refuses the key, the code a reader names under `forbidden` when the service refuses the plan
// itself, 'request-failed' for anything else.
export type PlanUsageReader = (provider: ModelProvider, apiKey: string) => Promise<Pick<ProviderPlanUsage, 'windows' | 'plan' | 'wallet'>>

const TIMEOUT_MS = 15_000
const BODY_LIMIT = 256 * 1024

export type PlanResponse = { ok: true; body: unknown } | { ok: false; status: number }

// agent: over that agent's proxy where one is active, as the agent's own requests go. forbidden:
// what a 403 means here (a key without the plan, say) instead of a refused key.
export type PlanFetchOptions = { agent?: AgentKind; forbidden?: UsageFailure }

// One GET to a plan endpoint with the provider's own headers under the ones given. A refused key
// throws auth-expired; a 403 throws what the reader named under `forbidden`, auth-expired where it
// named nothing; another non-2xx status comes back for the reader to judge, as a reader may try
// another path on a 404.
export async function fetchPlanJson(provider: Pick<ModelProvider, 'headers'>, url: string, headers: Readonly<Record<string, string>>, options: PlanFetchOptions = {}): Promise<PlanResponse> {
  const init = { headers: withProviderHeaders(provider.headers ?? {}, headers), redirect: 'error' as const, signal: AbortSignal.timeout(TIMEOUT_MS) }
  let response: Awaited<ReturnType<typeof fetchWithAgentProxy>>
  try {
    response = options.agent === undefined ? await fetch(url, init) : await fetchWithAgentProxy(options.agent, url, init)
  } catch (error) {
    throw new UsageFetchError('request-failed', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    if (response.status === 401) throw new UsageFetchError('auth-expired', `${url} answered 401`, { httpStatus: 401 })
    if (response.status === 403) throw new UsageFetchError(options.forbidden ?? 'auth-expired', `${url} answered 403`, { httpStatus: 403 })
    return { ok: false, status: response.status }
  }
  const text = await limitedProviderText(response, BODY_LIMIT).catch(() => null)
  if (text === null) throw new UsageFetchError('request-failed', `${url} answered too much or broke off`)
  try {
    return { ok: true, body: JSON.parse(text) }
  } catch {
    throw new UsageFetchError('request-failed', `${url} did not answer JSON`)
  }
}

// The origin of the plan's service: the host of the provider's Anthropic endpoint, when it is one
// of `hosts` over plain HTTPS. A key goes nowhere else.
export function planOrigin(provider: Pick<ModelProvider, 'anthropic'>, hosts: Readonly<Record<string, string>>): string {
  try {
    const url = new URL(provider.anthropic?.baseUrl ?? '')
    const origin = url.protocol === 'https:' && (url.port === '' || url.port === '443') ? hosts[url.hostname] : undefined
    if (origin) return origin
  } catch {
    // No address, or not a URL.
  }
  throw new UsageFetchError('request-failed', 'the provider is not at a host whose plan can be read')
}
