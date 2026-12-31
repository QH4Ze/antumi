import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginError, PluginHostError, SourceError, type PluginHostResult } from './index'
import { testPlugin, type TestPluginOptions } from './testing'

type Task = PluginHostResult<'tasks.get'>['task']
const task = (id: string, title: string): Task => ({
  id, title, details: '', status: 'review', agent: null, profileName: null, projects: [], dependsOn: [],
  source: null, conversationId: null, awaitingInput: false, createdAt: 1, updatedAt: 1
})
const access = (...scopes: string[]) => ({ antumi: scopes.map((scope) => ({ scope })) })
const manifest = (contributes: object, rest: object = {}) => ({
  id: 'test.plugin', version: '1.0.0', engines: { antumi: '*' }, contributes, entry: { runtime: 'node', main: 'main.mjs' }, access: access('tasks:read'), ...rest
})
const command = (run: NonNullable<TestPluginOptions['commands']>[string], options: Partial<TestPluginOptions> = {}) =>
  testPlugin({ manifest: manifest({ commands: [{ id: 'run', title: 'Run' }] }), commands: { run }, ...options })
// What the handler itself catches, as a plugin that handles refusals would.
const caught = async (run: () => Promise<unknown>): Promise<string> => {
  try { await run(); return 'none' } catch (error) { return error instanceof PluginHostError ? `${error.code}: ${error.message}` : `not a PluginHostError: ${String(error)}` }
}

describe('testPlugin calls', () => {
  it('runs every kind of handler and gives back what Antumi would take', async () => {
    const seen: unknown[] = []
    const plugin = testPlugin({
      manifest: manifest({
        events: ['task.created'], schedules: [{ id: 'daily', every: 60 }], commands: [{ id: 'hello', title: 'Hello' }],
        pages: [{ id: 'main', label: 'Main', entry: 'page/index.html' }],
        views: [{ id: 'panel', slot: 'panel', title: 'Panel', render: 'declarative' }, { id: 'frame', slot: 'overview', title: 'Frame', render: 'frame', entry: 'frame/index.html' }],
        mentions: [{ id: 'issues', label: 'Issues' }], promptContext: { label: 'Extra', match: { keywords: ['issue'] } },
        beforeTool: { label: 'Pushes', match: { kinds: ['command'] } }, quotas: [{ id: 'plan', title: 'Plan' }]
      }, { access: access('tasks:read', 'conversations:content', 'conversations:send', 'tools:refuse') }),
      events: { 'task.created': (event) => { seen.push(event) } },
      schedules: { daily: () => { seen.push('daily') } },
      commands: { hello: (args) => ({ notice: `Hello ${args?.text}` }) },
      pages: { main: { echo: (params) => ({ params, at: new Date(0) }) } },
      views: { panel: ({ target }) => ({ children: [{ type: 'detail', markdown: target?.id ?? 'none' }] }), frame: { load: () => 1 } },
      mentions: { issues: { search: (query, { conversationId }) => [{ id: '1', title: `${query} ${conversationId}` }], resolve: (item) => ({ title: item, text: 'body' }) } },
      promptContext: ({ text }) => text === 'nothing' ? null : { text: `about ${text}` },
      beforeTool: ({ command }) => command === 'git push' ? { deny: 'no pushes' } : undefined,
      quotas: { plan: ({ locale }) => ({ plan: locale, windows: [{ windowMinutes: 300, usedPercent: 20 }] }) }
    })
    await plugin.event('task.created', { taskId: 't1' }, 5)
    await plugin.schedule('daily')
    expect(seen).toEqual([{ name: 'task.created', at: 5, data: { taskId: 't1' } }, 'daily'])
    expect(await plugin.command('hello', { text: 'you' })).toEqual({ notice: 'Hello you' })
    // As JSON, which is what a page gets.
    expect(await plugin.page('main', 'echo', { a: 1 })).toEqual({ params: { a: 1 }, at: '1970-01-01T00:00:00.000Z' })
    expect(await plugin.page('main', 'echo')).toMatchObject({ params: null })
    expect(await plugin.page('frame', 'load')).toBe(1)
    expect(await plugin.view('panel', { kind: 'task', id: 't1' })).toEqual({ children: [{ type: 'detail', markdown: 't1' }] })
    expect(await plugin.searchMentions('issues', 'log', 'c1')).toEqual([{ id: '1', title: 'log c1' }])
    expect(await plugin.resolveMention('issues', '1')).toEqual({ title: '1', text: 'body' })
    expect(await plugin.promptContext({ conversationId: 'c1', text: 'issue 1' })).toEqual({ text: 'about issue 1' })
    expect(await plugin.promptContext({ conversationId: 'c1', text: 'nothing' })).toBeNull()
    const call = { conversationId: 'c1', kind: 'command', tool: 'Bash', title: 'push' } as const
    expect(await plugin.beforeTool({ ...call, command: 'git push' })).toEqual({ deny: 'no pushes' })
    expect(await plugin.beforeTool({ ...call, command: 'ls' })).toBeNull()
    expect(await plugin.quota('plan')).toEqual({ plan: 'zh-CN', windows: [{ windowMinutes: 300, usedPercent: 20 }] })
  })

  it('asks a memory store and hands it a message, with the conversation only where it may read it', async () => {
    const seen: unknown[] = []
    const make = (...scopes: Parameters<typeof access>) => testPlugin({
      manifest: manifest({ memory: { label: 'Mem0', remember: true } }, { access: access('conversations:content', 'conversations:send', ...scopes), engines: { antumi: '>=0.23.4-beta.4' } }),
      memory: { recall: ({ text, conversationId }) => ({ text: `${text} ${conversationId}` }), remember: (message) => { seen.push(message) } }
    })
    expect(await make('conversations:read').recall({ text: 'hi', conversationId: 'c1' })).toEqual({ text: 'hi c1' })
    expect(await make().recall({ text: 'hi', conversationId: 'c1' })).toEqual({ text: 'hi undefined' })
    await make().remember({ text: 'hi', conversationId: 'c1', at: 1000, project: '/work/app' })
    await make('conversations:read').remember({ text: 'hi', project: '/work/app' })
    expect(seen).toEqual([{ text: 'hi', at: 1000 }, { text: 'hi', at: expect.any(Number), project: '/work/app' }])
  })

  it('looks at a check-in and claims it, in two calls that Antumi\'s own rules check', async () => {
    const claims: unknown[] = []
    const plugin = testPlugin({
      manifest: manifest({ quotas: [{ id: 'plan', title: 'Plan' }], checkins: [{ id: 'daily', target: { quota: 'plan' }, timeZone: 'Asia/Shanghai' }] }, { engines: { antumi: '>=1.0.0' } }),
      quotas: { plan: () => ({ subject: 'user-1', wallet: { balance: '1' } }) },
      checkins: {
        daily: {
          inspect: () => ({ state: claims.length ? 'done' : 'available', subject: 'user-1', streakDays: claims.length }),
          claim: ({ expectedSubject, expectedDay, attemptId }) => { claims.push([expectedSubject, expectedDay, attemptId]); return { state: 'claimed', subject: 'user-1' } }
        }
      }
    })
    expect(await plugin.inspectCheckin('daily')).toEqual({ state: 'available', subject: 'user-1', streakDays: 0 })
    const attemptId = '6f1c1f0e-3f4b-4d0b-9a53-0c7a5a0f0c11'
    expect(await plugin.claimCheckin('daily', { expectedSubject: 'user-1', expectedDay: '2026-01-02', attemptId })).toEqual({ state: 'claimed', subject: 'user-1' })
    await plugin.claimCheckin('daily', { expectedSubject: 'user-1', expectedDay: '2026-01-02' })
    expect(claims).toEqual([['user-1', '2026-01-02', attemptId], ['user-1', '2026-01-02', expect.stringMatching(/^[0-9a-f-]{36}$/)]])
    expect(await plugin.inspectCheckin('daily')).toMatchObject({ state: 'done', streakDays: 2 })
    await expect(plugin.claimCheckin('daily', { expectedSubject: 'user-1', expectedDay: '02/01/2026' })).rejects.toThrow()
  })

  it('calls a tool as an agent\'s call reaches it, and tells what the agent would read', async () => {
    const declared = { title: 'Find', description: 'Finds an issue', inputSchema: { type: 'object' } }
    const contributes = { tools: ['find', 'raw', 'long', 'broken'].map((name) => ({ ...declared, name })), settings: [{ key: 'token', type: 'secret', label: 'Token', required: true }] }
    const tools: TestPluginOptions['tools'] = {
      find: ({ key }, { secrets, conversationId }) => `${String(key)} ${secrets.token} ${conversationId}`,
      raw: () => ({ text: 'No such issue', isError: true }),
      long: () => 'x'.repeat(50_001),
      broken: () => { throw new PluginError('Tracker is down') }
    }
    const plugin = testPlugin({ manifest: manifest(contributes), tools, secrets: { token: 's3cret' } })
    expect(await plugin.tool('find', { key: 'A-1' }, 'c1')).toEqual({ text: 'A-1 s3cret undefined' })
    expect(await plugin.tool('raw')).toEqual({ text: 'No such issue', isError: true })
    await expect(plugin.tool('long')).rejects.toThrow('50000')
    await expect(plugin.tool('broken')).rejects.toThrow('Tracker is down')
    const reader = testPlugin({ manifest: manifest(contributes, { access: access('conversations:read') }), tools })
    expect(await reader.tool('find', { key: 'A-1' }, 'c1')).toEqual({ text: 'A-1 undefined c1' })
    // One to one with the manifest, said when the plugin starts.
    await expect(testPlugin({ manifest: manifest(contributes), tools: { find: tools.find! } }).tool('find')).rejects.toThrow('tools must match')
  })

  it('gives a handler the settings with their defaults, the secrets, the language and the directory', async () => {
    const settings = [
      { key: 'greeting', type: 'text', label: 'Greeting', required: false, default: 'hi' }, { key: 'loud', type: 'boolean', label: 'Loud', required: false },
      { key: 'site', type: 'url', label: 'Site', required: true }, { key: 'token', type: 'secret', label: 'Token', required: true }
    ]
    const options = {
      manifest: manifest({ settings, commands: [{ id: 'run', title: 'Run' }] }),
      commands: { run: (_args: unknown, { settings, secrets, locale, dataDir, signal }: { settings: object; secrets: object; locale: string; dataDir: string; signal: AbortSignal }) => ({ notice: JSON.stringify({ settings, secrets, locale, dataDir, aborted: signal.aborted }) }) }
    }
    const told = async (given: Partial<TestPluginOptions>): Promise<unknown> => JSON.parse((await testPlugin({ ...options, ...given }).command('run')).notice ?? '')
    expect(await told({ settings: { site: 'https://a.test' }, secrets: { token: 's' }, locale: 'pt-BR', dataDir: '/data' }))
      .toEqual({ settings: { greeting: 'hi', loud: false, site: 'https://a.test' }, secrets: { token: 's' }, locale: 'pt-BR', dataDir: '/data', aborted: false })
    expect(await told({})).toMatchObject({ settings: { greeting: 'hi', loud: false }, secrets: {}, locale: 'zh-CN', dataDir: expect.stringContaining('give-testPlugin-a-dataDir') })
    expect(() => testPlugin({ ...options, settings: { other: 'x' } })).toThrow('no setting other')
    expect(() => testPlugin({ ...options, settings: { token: 'x' } })).toThrow('goes in secrets')
    expect(() => testPlugin({ ...options, settings: { site: 'not a url' } })).toThrow('Setting site cannot hold "not a url"')
    expect(() => testPlugin({ ...options, secrets: { site: 'x' } })).toThrow('no secret site')
  })

  it('checks results and errors as the runtime does, keeping what went wrong as the cause', async () => {
    const long = await command(() => ({ notice: 'x'.repeat(501) })).command('run').catch((error: unknown) => error)
    expect(long).toBeInstanceOf(SourceError)
    expect(long).toMatchObject({ code: 'request-failed', cause: { issues: [{ path: ['notice'] }] } })
    const broken = new TypeError('no such field')
    await expect(command(() => { throw broken }).command('run')).rejects.toMatchObject({ code: 'request-failed', message: 'no such field', cause: broken })
    const refused = new PluginError('Set a URL first', 'invalid-settings')
    await expect(command(() => { throw refused }).command('run')).rejects.toBe(refused)
    await expect(command(() => {}, { commands: {} }).command('run')).rejects.toThrow('Plugin commands must match the manifest exactly')
    await expect(command(() => {}).command('other')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('refuses a view Antumi would not show, undeclared commands included', async () => {
    const view = (action: string, title = 'View') => testPlugin({
      manifest: manifest({ commands: [{ id: 'run', title: 'Run' }], views: [{ id: 'card', slot: 'overview', title: 'Card', render: 'declarative' }] }),
      commands: { run: () => {} }, views: { card: () => ({ title, children: [{ type: 'actions', actions: [{ label: 'Go', command: action }] }] }) }
    }).view('card')
    expect((await view('run')).title).toBe('View')
    await expect(view('missing')).rejects.toThrow('undeclared command missing')
    await expect(view('run', 'x'.repeat(121))).rejects.toThrow('视图无效：title')
  })

  it('cancels the running call, and the calls after it', async () => {
    const controller = new AbortController()
    const aborted: boolean[] = []
    const plugin = command((_args, { signal }) => new Promise(() => { signal.addEventListener('abort', () => { aborted.push(signal.aborted) }) }), { signal: controller.signal })
    const running = plugin.command('run')
    setTimeout(() => controller.abort(), 5)
    await expect(running).rejects.toThrow('插件调用已取消')
    expect(aborted).toEqual([true])
    await expect(plugin.command('run')).rejects.toThrow('插件调用已取消')
  })

  it('answers a page asking the browser, and says when the test gave none', async () => {
    const options: TestPluginOptions = {
      manifest: manifest({ pages: [{ id: 'main', label: 'Main', entry: 'page/index.html' }] }, { browserSites: [{ id: 'site', origin: 'https://a.test', loginPath: '/login' }] }),
      pages: { main: { status: (_params, { browser }) => browser({ action: 'status', site: 'site' }) } }
    }
    expect(await testPlugin({ ...options, browser: async () => ({ connected: true }) }).page('main', 'status')).toEqual({ connected: true })
    await expect(testPlugin({ ...options, browser: async () => { throw new Error('not signed in') } }).page('main', 'status')).rejects.toThrow('not signed in')
    await expect(testPlugin(options).page('main', 'status')).rejects.toThrow('give testPlugin a browser')
  })
})

describe('testPlugin host', () => {
  it('answers with what the test gives, records the calls, and lets the test refuse one', async () => {
    const plugin = command(async (args, { host }) => {
      const id = args?.text ?? ''
      try { return { notice: (await host.call('tasks.get', { id })).task.title } } catch (error) {
        if (error instanceof PluginHostError && error.code === 'not-found') return { notice: 'gone' }
        throw error
      }
    }, { answers: { 'tasks.get': ({ id }) => { if (id === 't1') return { task: task('t1', 'Fix login') }; throw new PluginHostError('not-found', 'no such task') } } })
    expect(await plugin.command('run', { text: 't1' })).toEqual({ notice: 'Fix login' })
    expect(await plugin.command('run', { text: 't2' })).toEqual({ notice: 'gone' })
    expect(plugin.calls).toEqual([{ method: 'tasks.get', params: { id: 't1' } }, { method: 'tasks.get', params: { id: 't2' } }])
  })

  it('stands for an Antumi with other host methods, and host.has says which', async () => {
    const run = (hostMethods?: TestPluginOptions['hostMethods']) => {
      const plugin = command(async (_args, { host }) => ({ notice: [
        host.has('tasks.list'), host.has('tasks.update'), await caught(() => host.call('tasks.list', {})), await caught(() => host.call('tasks.update', { id: 't1', title: 'New' }))
      ].join('; ') }), { answers: { 'tasks.list': () => ({ tasks: [], total: 0 }) }, ...(hostMethods ? { hostMethods } : {}) })
      return plugin.command('run').then((result) => result.notice)
    }
    // Having the method is one thing, the scope for it another.
    expect(await run()).toMatch(/^true; true; none; access-denied: /)
    expect(await run(['tasks.list'])).toBe('true; false; none; unknown-method: Antumi 没有宿主方法 tasks.update')
    expect(await run([])).toMatch(/^false; false; unknown-method: .*; unknown-method: /)
    expect(await run('unsaid')).toMatch(/^true; false; none; unknown-method: /)
    expect(await run('none')).toMatch(/^false; false; unsupported: .*; unsupported: /)
  })

  it('fails the test, whatever the handler catches, on a missing, wrong or throwing answer', async () => {
    const swallowing = (answers?: TestPluginOptions['answers']) => command(async (_args, { host }) => { await host.call('tasks.list', {}).catch(() => {}) }, { answers }).command('run')
    await expect(swallowing()).rejects.toThrow("called tasks.list, which the test does not answer: add 'tasks.list'")
    await expect(swallowing({ 'tasks.list': () => ({ tasks: [], total: 0.5 }) })).rejects.toThrow('answer to tasks.list is not one Antumi gives: total')
    const broken = new Error('a slip in the test')
    await expect(swallowing({ 'tasks.list': () => { throw broken } })).rejects.toBe(broken)
  })

  it('stores data across calls under Antumi\'s limits, for the test to fill and read', async () => {
    const plugin = command(async (args, { host: { storage } }) => {
      const count = await storage.get('count')
      await storage.set('count', typeof count === 'number' ? count + 1 : 1)
      if (args?.text) return { notice: await caught(() => storage.set('big', args.text === 'value' ? 'x'.repeat(64 * 1024) : 'x'.repeat(60 * 1024))) }
      return { notice: `${await storage.keys('c')} ${await storage.delete('none')}` }
    })
    plugin.storage.set('count', 4)
    expect(await plugin.command('run')).toEqual({ notice: 'count false' })
    await plugin.command('run')
    expect(plugin.storage.get('count')).toBe(6)
    expect((await plugin.command('run', { text: 'value' })).notice).toMatch(/^invalid-params: /)
    for (let index = 0; index < 17; index += 1) plugin.storage.set(`fill-${index}`, 'x'.repeat(60 * 1024))
    expect((await plugin.command('run', { text: 'total' })).notice).toMatch(/^storage-full: /)
    expect(plugin.storage.has('big')).toBe(false)
  })

  it('refuses the 65th request of one call and a call left unawaited', async () => {
    const plugin = command(async (_args, { host }) => {
      const outcomes = await Promise.all(Array.from({ length: 65 }, () => caught(() => host.storage.keys())))
      return { notice: outcomes.filter((outcome) => outcome !== 'none').join() }
    })
    expect((await plugin.command('run')).notice).toMatch(/^rate-limited: /)
    expect(plugin.calls).toHaveLength(64)
    expect((await plugin.command('run')).notice).toMatch(/^rate-limited: /)
    await expect(command((_args, { host }) => { void host.storage.keys().catch(() => {}) }).command('run')).rejects.toThrow('插件没有等待宿主调用完成')
  })

  describe('with fake timers', () => {
    afterEach(() => { vi.useRealTimers() })
    it('still answers', async () => {
      vi.useFakeTimers()
      expect(await command(async (_args, { host }) => ({ notice: `${await host.storage.delete('x')}` })).command('run')).toEqual({ notice: 'false' })
    })
  })
})

describe('testPlugin with a background', () => {
  const manifest = {
    id: 'demo.stays', version: '1.0.0', engines: { antumi: '>=0.27.0 <1.0.0' }, entry: { runtime: 'node', main: 'main.js' },
    access: { antumi: [] }, contributes: { background: { label: 'Inbox' } }
  }

  it('runs until it is stopped, past the host calls one call may make', async () => {
    let ended = false
    const plugin = testPlugin({
      manifest,
      background: async ({ host, signal }) => {
        signal.addEventListener('abort', () => { ended = true })
        for (let index = 0; index < 100; index++) await host.storage.set('count', index)
      }
    })
    const running = await plugin.background()
    expect(plugin.storage.get('count')).toBe(99)
    expect(ended).toBe(false)
    running.stop()
    expect(ended).toBe(true)
  })

  it('rejects when the handler throws, and goes with the declaration alone', async () => {
    await expect(testPlugin({ manifest, background: () => { throw new Error('port taken') } }).background()).rejects.toThrow('port taken')
    await expect(testPlugin({ manifest }).background()).rejects.toThrow('contributes.background')
  })
})
