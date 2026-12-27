import { afterEach, describe, expect, it, vi } from 'vitest'

const fetchWithAgentProxy = vi.hoisted(() => vi.fn())
vi.mock('../agent-proxy', () => ({ fetchWithAgentProxy }))

import { fetchPlanJson } from './plan-usage-reader'

afterEach(() => {
  vi.unstubAllGlobals()
  fetchWithAgentProxy.mockReset()
})

describe('fetchPlanJson', () => {
  it('throws auth-expired on 401 and defaults 403 to auth-expired when forbidden is omitted', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }))
    await expect(fetchPlanJson({}, 'https://api.example.com/usage', {})).rejects.toMatchObject({
      code: 'auth-expired', details: { httpStatus: 401 }
    })

    vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }))
    await expect(fetchPlanJson({}, 'https://api.example.com/usage', {})).rejects.toMatchObject({
      code: 'auth-expired', details: { httpStatus: 403 }
    })
    expect(fetchWithAgentProxy).not.toHaveBeenCalled()
  })

  it('uses the named forbidden code on 403 and routes through fetchWithAgentProxy when agent is set', async () => {
    fetchWithAgentProxy.mockResolvedValueOnce(Response.json({ ok: true }))
    const ok = await fetchPlanJson(
      { headers: { 'User-Agent': 'custom/1', Authorization: 'ignored' } },
      'https://opencode.ai/inference/go/v1/usage',
      { Authorization: 'Bearer go-key' },
      { agent: 'opencode', forbidden: 'no-subscription' }
    )
    expect(ok).toEqual({ ok: true, body: { ok: true } })
    expect(fetchWithAgentProxy).toHaveBeenCalledWith(
      'opencode',
      'https://opencode.ai/inference/go/v1/usage',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ 'User-Agent': 'custom/1', Authorization: 'Bearer go-key' })
      })
    )

    fetchWithAgentProxy.mockResolvedValueOnce(new Response(null, { status: 403 }))
    await expect(fetchPlanJson({}, 'https://opencode.ai/inference/go/v1/usage', {}, { agent: 'opencode', forbidden: 'no-subscription' })).rejects.toMatchObject({
      code: 'no-subscription', details: { httpStatus: 403 }
    })
  })
})
