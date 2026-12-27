import { afterEach, describe, expect, it, vi } from 'vitest'
import { MODEL_PROVIDER_PRESETS, type ModelProvider } from '@antumi/protocol'
import { parseOpenCodeGoUsage, readOpenCodeGoPlanUsage } from './opencode-go-plan-usage'

const preset = MODEL_PROVIDER_PRESETS['opencode-go']
const provider: ModelProvider = {
  id: 'opencode-go-1', name: preset.name, preset: 'opencode-go', anthropic: preset.anthropic, openai: preset.openai,
  models: [...preset.models], defaultModel: preset.defaultModel, smallModel: preset.smallModel, agents: [],
  hasKey: true, revision: 1, createdAt: 0, updatedAt: 0
}

const full = {
  usage: {
    rolling: { percent: 12.5, resetsAt: '2026-12-25T12:00:00.000Z', status: 'ok' },
    weekly: { percent: 40, resetsAt: 1_800_500_000, status: 'ok' },
    monthly: { percent: 88, resetsAt: 1_800_500_000_000, status: 'rate-limited' }
  }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('OpenCode Go plan usage', () => {
  it('reads the three windows in order, resets as ISO text or in seconds or milliseconds', () => {
    expect(parseOpenCodeGoUsage(full)).toEqual({ plan: null, windows: [
      { kind: 'session', model: null, usedPercent: 12.5, windowMinutes: 300, resetsAt: Date.parse('2026-12-25T12:00:00.000Z') },
      { kind: 'weekly', model: null, usedPercent: 40, windowMinutes: 10_080, resetsAt: 1_800_500_000_000 },
      { kind: 'monthly', model: null, usedPercent: 88, windowMinutes: 43_200, resetsAt: 1_800_500_000_000 }
    ] })
  })

  it('keeps a window it cannot place a reset on, and reads nothing usable as no windows', () => {
    const windows = parseOpenCodeGoUsage({ usage: { weekly: { percent: 5, resetsAt: 'not a date' }, monthly: { percent: 5, resetsAt: -1 } } }).windows
    expect(windows).toEqual([
      { kind: 'weekly', model: null, usedPercent: 5, windowMinutes: 10_080, resetsAt: null },
      { kind: 'monthly', model: null, usedPercent: 5, windowMinutes: 43_200, resetsAt: null }
    ])
    for (const body of [{}, { usage: {} }, { usage: { rolling: { percent: '40' } } }, { usage: { rolling: { percent: null } } }]) {
      expect(() => parseOpenCodeGoUsage(body)).toThrow(expect.objectContaining({ code: 'request-failed' }))
    }
  })

  it('clamps a share outside 0 to 100', () => {
    expect(parseOpenCodeGoUsage({ usage: { rolling: { percent: 140 } } }).windows).toEqual([
      { kind: 'session', model: null, usedPercent: 100, windowMinutes: 300, resetsAt: null }
    ])
    expect(parseOpenCodeGoUsage({ usage: { rolling: { percent: -5 } } }).windows[0]).toMatchObject({ usedPercent: 0 })
  })

  it('asks opencode.ai with the key as a bearer token', async () => {
    const fetch = vi.fn(async () => Response.json(full))
    vi.stubGlobal('fetch', fetch)
    expect(await readOpenCodeGoPlanUsage(provider, 'go-key')).toMatchObject({ plan: null, windows: [{ kind: 'session' }, { kind: 'weekly' }, { kind: 'monthly' }] })
    expect(fetch).toHaveBeenCalledWith('https://opencode.ai/inference/go/v1/usage', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer go-key', Accept: 'application/json' }), redirect: 'error'
    }))
  })

  it('reads a refused key as auth-expired, and a key without a subscription as no-subscription', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }))
    await expect(readOpenCodeGoPlanUsage(provider, 'bad')).rejects.toMatchObject({ code: 'auth-expired' })
    // What a key with no Go subscription answers (an EntitlementError): the body only describes it.
    vi.stubGlobal('fetch', async () => Response.json({ error: { type: 'entitlement_error', message: 'No Go subscription for this key' } }, { status: 403 }))
    await expect(readOpenCodeGoPlanUsage(provider, 'key')).rejects.toMatchObject({ code: 'no-subscription', details: { httpStatus: 403 } })
  })

  it('sends the provider\'s own headers under its key, never over it', async () => {
    const fetch = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => Response.json(full))
    vi.stubGlobal('fetch', fetch)
    await readOpenCodeGoPlanUsage({ ...provider, headers: { 'User-Agent': 'proxy-client/1', Authorization: 'nope' } }, 'go-key')
    expect(fetch.mock.calls[0]?.[1].headers).toMatchObject({ 'User-Agent': 'proxy-client/1', Authorization: 'Bearer go-key' })
  })

  it('never sends the key to another host', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const baseUrl of ['https://opencode.ai.example.org/inference/go/anthropic', 'http://opencode.ai/inference/go/anthropic', 'https://opencode.ai:8443/inference/go/anthropic']) {
      await expect(readOpenCodeGoPlanUsage({ ...provider, anthropic: { auth: 'auth_token', env: {}, baseUrl } }, 'key')).rejects.toMatchObject({ code: 'request-failed' })
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})