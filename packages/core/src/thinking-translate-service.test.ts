import { mkdtemp, rm, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CredentialStore } from './credential-store'
import { QuickRequests } from './quick-request'
import { ThinkingTranslateCache } from './thinking-translate-cache'
import type { ThinkingFetch, ThinkingResponse } from './thinking-translate-engine'
import { ThinkingTranslateService } from './thinking-translate-service'

function jsonResponse(body: unknown, status = 200): ThinkingResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERR',
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    body: null,
    json: async () => body,
    text: async () => JSON.stringify(body)
  }
}

function sseResponse(lines: string[]): ThinkingResponse {
  const encoder = new TextEncoder()
  const chunks = lines.map((line) => encoder.encode(`${line}\n`))
  let index = 0
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: {
      getReader: () => {
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            const next = chunks[index++]
            if (next) controller.enqueue(next)
            else controller.close()
          }
        })
        return stream.getReader()
      }
    },
    json: async () => { throw new Error('not json') },
    text: async () => lines.join('\n')
  }
}

const dirs: string[] = []
const caches: ThinkingTranslateCache[] = []

afterEach(async () => {
  for (const cache of caches.splice(0)) cache.close()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function setup(fetchImpl: ThinkingFetch, quickReply = '小模型译文结果') {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'antumi-thinking-'))
  dirs.push(dir)
  const credentials = new CredentialStore(path.join(dir, 'credentials.json'))
  await credentials.load()
  const cache = new ThinkingTranslateCache(path.join(dir, 'antumi.db'))
  caches.push(cache)
  const quick = new QuickRequests({
    catalog: async () => ({ models: [{ id: 'haiku', label: 'Haiku', description: null, efforts: [], isDefault: true }], modes: [] }),
    run: async () => JSON.stringify({ result: quickReply })
  })
  const service = new ThinkingTranslateService({
    file: path.join(dir, 'thinking-translate.json'),
    credentials,
    cache,
    quick,
    routes: {
      agents: () => ['claude'],
      resolve: () => ({ agent: 'claude', source: 'auto', model: 'haiku' })
    },
    costBaseline: () => ({ model: null, context: null, price: null }),
    conversationHasReasoning: (id) => (id === 'conv-with' ? 'has-text' : 'no-text'),
    proxyStatus: async () => null,
    fetchImpl
  })
  return { dir, credentials, cache, service }
}

describe('ThinkingTranslateService', () => {
  it('stores keys and custom prompt in credentials only, masks them, and blocks key carry-over on URL change', async () => {
    const { dir, service } = await setup(async () => jsonResponse({}))
    const saved = await service.saveChannel({
      id: 'default',
      name: '主力渠道',
      baseUrl: 'https://api.example.com/v1',
      model: 'deepseek-v4',
      apiKey: 'sk-secret-key-VnBY'
    })
    expect(saved.settings.channels[0]?.hasKey).toBe(true)
    expect(saved.settings.channels[0]?.keyMask).toBe('sk-••••VnBY')

    const updated = await service.updateSettings({ style: 'custom', customPrompt: '请保持客观冷静的专业技术风格' })
    expect(updated.settings.hasCustomPrompt).toBe(true)
    expect(updated.settings.customPromptMask).toContain('••••')

    const diskConfig = await readFile(path.join(dir, 'thinking-translate.json'), 'utf8')
    expect(diskConfig).not.toContain('sk-secret-key-VnBY')
    expect(diskConfig).not.toContain('请保持客观冷静')

    // Changing baseUrl without a new apiKey must reject to prevent secret exfiltration.
    await expect(service.saveChannel({
      id: 'default',
      name: '主力渠道',
      baseUrl: 'https://evil.example.net/v1',
      model: 'deepseek-v4',
      apiKey: ''
    })).rejects.toThrow(/API Key/)

    const cleared = await service.clearChannelKey('default')
    expect(cleared.settings.channels[0]?.hasKey).toBe(false)
  })

  it('translates via machine with MyMemory fallback and caches result', async () => {
    let calls = 0
    const { service } = await setup(async (url) => {
      calls++
      const target = String(url)
      if (target.includes('translate.googleapis.com')) return jsonResponse({}, 503)
      return jsonResponse({ responseData: { translatedText: '让我检查配置文件并核实逻辑。' } })
    })
    await service.updateSettings({ mode: 'machine' })
    const first = await service.translate({ requestId: 'r1', kind: 'reasoning', text: 'Let me inspect the configuration file and verify the logic.', to: 'zh-CN' })
    expect(first.cached).toBe(false)
    expect(first.engine).toBe('machine')
    expect(first.text).toBe('让我检查配置文件并核实逻辑。')
    expect(first.cacheCount).toBe(1)

    const beforeSecond = calls
    const second = await service.translate({ requestId: 'r2', kind: 'reasoning', text: 'Let me inspect the configuration file and verify the logic.', to: 'zh-CN' })
    expect(second.cached).toBe(true)
    expect(calls).toBe(beforeSecond)

    const cleared = await service.clearCache()
    expect(cleared.cacheCount).toBe(0)
  })

  it('streams OpenAI-compatible SSE chunks and supports fetching models and testing channel', async () => {
    const { service } = await setup(async (url) => {
      const target = String(url)
      if (target.endsWith('/models')) return jsonResponse({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-v4' }] })
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"先核对"}}]}',
        'data: {"choices":[{"delta":{"content":"现有路由配置。"}}]}',
        'data: [DONE]'
      ])
    })
    await service.saveChannel({ id: 'default', name: '主力', baseUrl: 'https://api.example.com/v1', model: 'deepseek-v4', apiKey: 'sk-abc123456789' })
    await service.updateSettings({ mode: 'ai', aiSource: 'custom' })

    const models = await service.fetchModels({ channelId: 'default', baseUrl: 'https://api.example.com/v1' })
    expect(models.ok).toBe(true)
    expect(models.models).toEqual(['deepseek-v4', 'gpt-4o-mini'])

    const chunks: string[] = []
    const res = await service.translate(
      { requestId: 's1', kind: 'reasoning', text: 'First verify the existing route configuration carefully.', to: 'zh-CN', stream: true },
      (_delta, acc) => chunks.push(acc)
    )
    expect(res.text).toBe('先核对现有路由配置。')
    expect(chunks.at(-1)).toBe('先核对现有路由配置。')
  })

  it('batch-translates tool summaries while preserving paths and skips Chinese titles', async () => {
    const { service } = await setup(async () => jsonResponse({
      choices: [{ message: { content: JSON.stringify({ k1: '正在读取 ⟪T0⟫ 中的配置' }) } }]
    }))
    await service.saveChannel({ id: 'default', name: '主力', baseUrl: 'https://api.example.com/v1', model: 'deepseek-v4', apiKey: 'sk-abc123456789' })
    await service.updateSettings({ mode: 'ai', aiSource: 'custom' })

    const batch = await service.translateBatch({
      kind: 'tool-summary',
      to: 'zh-CN',
      items: [
        { key: 'k1', text: 'Reading configuration from packages/core/src/main.ts:12' },
        { key: 'k2', text: 'packages/core/src/main.ts:12' }
      ]
    })
    expect(batch.results.k1).toBe('正在读取 packages/core/src/main.ts:12 中的配置')
    expect(batch.results.k2).toBe('packages/core/src/main.ts:12')

    const diag = await service.diagnose({ conversationId: 'conv-no', to: 'zh-CN' })
    expect(diag.conversationHasReasoning).toBe('no-text')
    expect(diag.engine.mode).toBe('ai')
  })

  it('translates reasoning using Antumi small model route and reports route in diagnose', async () => {
    const { service } = await setup(async () => jsonResponse({}), '先检查路由配置，再验证结果。')
    await service.updateSettings({ mode: 'ai', aiSource: 'small-model' })
    const res = await service.translate({
      requestId: 'sm1',
      kind: 'reasoning',
      text: 'Let us inspect the routing configuration first and verify the output.',
      to: 'zh-CN'
    })
    expect(res.engine).toBe('small-model')
    expect(res.model).toBe('haiku')
    expect(res.text).toBe('先检查路由配置，再验证结果。')
    const diag = await service.diagnose({ conversationId: 'conv-with', to: 'zh-CN' })
    expect(diag.conversationHasReasoning).toBe('has-text')
    expect(diag.engine.ok).toBe(true)
    expect(diag.engine.aiSource).toBe('small-model')
  })
})
