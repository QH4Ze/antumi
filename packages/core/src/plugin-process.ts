import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { MAX_PLUGIN_BACKGROUND_HOST_PER_MINUTE, MAX_PLUGIN_HOST_IN_FLIGHT, PLUGIN_BACKGROUND_HEAP_MB, PLUGIN_BACKGROUND_STOP_MS, MAX_PLUGIN_HOST_PER_CALL, PLUGIN_ANSWERED_METHODS, PLUGIN_HOST_CALLS, PLUGIN_HOST_FEATURE, PLUGIN_PROTOCOL_VERSION, PluginMessage, pluginSchemas, type PluginManifest, type PluginMethod, type PluginParams, type PluginResult, type LoginPrompt, type SourceUser } from '@antumi/protocol'
import { SourceError } from './source-error'
import type { LoginSession, SourceCredential, SourceProvider, SourceSettings } from './source-provider'
import { PluginBrowserResult, type PluginBrowserRequest } from '@antumi/protocol'
import type { PluginHostAnswer } from './plugin-host'
import { PluginCallEnded, PluginProcessSlots, timedOut } from './plugin-process-slots'
import { admit } from './plugin-rate-limits'
import { carriedSecrets, masked, PluginRuns, type PluginRunRecording } from './plugin-runs'

export type PluginBrowserCall = (request: PluginBrowserRequest, signal: AbortSignal) => Promise<PluginBrowserResult>
// The host during one call of the plugin (PluginHost, bound to the installed plugin), and the
// methods it has.
export type PluginHostAccess = {
  readonly methods: readonly string[]
  call(method: string, params: unknown, signal: AbortSignal): Promise<PluginHostAnswer>
}
// Between a call that is ready to go and its message being written, for one that must not be sent
// twice. prepare may refuse it, and nothing is sent then. sending is called right before the write:
// from then on the plugin may have it, whatever becomes of the call.
export type PluginSendGate = { prepare(): Promise<void>; sending(): void }
// A claim waits this long for its turn; once sent it has its whole time, however long it waited.
const CLAIM_WAIT_MS = 15_000
const CLAIM_RUN_MS = 60_000
const CLAIM_MS = CLAIM_WAIT_MS + CLAIM_RUN_MS + 15_000
const hostCalls = new Set<string>(PLUGIN_HOST_CALLS)
const answeredMethods = new Set<string>(PLUGIN_ANSWERED_METHODS)

const MAX_OUTPUT = 8 * 1024 * 1024
const RESERVED_ENV = /^(?:NODE_|ELECTRON_|ANTUMI_HOME$|LD_|DYLD_)/i
// What a plugin writes to stderr goes to core's log, as far as a log can take it from one call.
const LOGGED_LINES = 50
const LOGGED_LINE_LENGTH = 500
// Past PLUGIN_BACKGROUND_STOP_MS, for an SDK that ends its process at that time to have done so.
const BACKGROUND_STOP_MARGIN_MS = 500

// Lines as they complete, stripped of control characters, masked, then cut to a length, up to a count.
export function stderrLines(log: (line: string) => void, limit = LOGGED_LINES, mask: (line: string) => string = (line) => line): { write(chunk: Buffer): void; end(): void } {
  let partial = ''
  let logged = 0
  const emit = (line: string) => {
    const plain = line.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim()
    if (!plain || logged > limit) return
    logged += 1
    const text = mask(plain)
    log(logged > limit ? '…（后面的输出没有记录）' : text.length > LOGGED_LINE_LENGTH ? `${text.slice(0, LOGGED_LINE_LENGTH)}…` : text)
  }
  return {
    write(chunk) {
      const lines = (partial + chunk.toString('utf8')).split('\n')
      partial = lines.pop() ?? ''
      if (partial.length > LOGGED_LINE_LENGTH * 4) partial = partial.slice(0, LOGGED_LINE_LENGTH * 4)
      lines.forEach(emit)
    },
    end() {
      if (partial) emit(partial)
      partial = ''
    }
  }
}

// The market scan relies on this: it lets a backend entry use process.env whole because only the
// declared variables are in it. Every way of starting a backend must go through here.
export function pluginEnvironment(names: readonly string[], env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { PATH: env.PATH ?? '', ELECTRON_RUN_AS_NODE: '1' }
  for (const name of names) {
    if (RESERVED_ENV.test(name)) throw new Error(`插件不能声明运行时变量 ${name}`)
    if (env[name] !== undefined) result[name] = env[name]
  }
  return result
}

// What every plugin's processes share (PluginRegistry): how many run at once and what is remembered
// of them. secrets: what this plugin holds beyond what a call carries, masked in its output.
export type PluginProcessShared = { slots?: PluginProcessSlots; runs?: PluginRuns; secrets?: () => readonly string[] }

// A process lives for one operation, including all of a login's questions; a background's until it is
// stopped or ends by itself.
export class PluginProcess {
  private readonly controllers = new Set<AbortController>()
  private readonly calls = new Set<Promise<unknown>>()
  private stopped = false
  private readonly slots: PluginProcessSlots
  private readonly runs: PluginRuns
  private readonly secrets: () => readonly string[]
  // The methods the plugin's SDK said it answers (handshake features), from the last handshake;
  // undefined until one has happened, as for a plugin core has not started since it began.
  announced: readonly string[] | undefined
  // The manifest's events its backend handles, from the same handshake: all of them unless its SDK
  // said fewer. Undefined while announced is.
  handledEvents: readonly string[] | undefined
  // Told once, when a handshake first says what the plugin answers.
  onAnnounced?: () => void

  constructor(
    readonly manifest: PluginManifest,
    private readonly main: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly log: (line: string) => void = (line) => console.error(`[antumi-core] plugin ${manifest.id}: ${line}`),
    shared: PluginProcessShared = {}
  ) {
    this.slots = shared.slots ?? new PluginProcessSlots()
    this.runs = shared.runs ?? new PluginRuns()
    this.secrets = shared.secrets ?? (() => [])
  }

  stop(): void {
    this.stopped = true
    for (const controller of this.controllers) controller.abort()
  }

  get isStopped(): boolean { return this.stopped }

  // Every process it started is gone, and with them what they held open.
  async ended(): Promise<void> { await Promise.allSettled([...this.calls]) }

  // host: offered (handshake feature host-api) only for the calls PLUGIN_HOST_CALLS names.
  call<M extends PluginMethod>(method: M, params: PluginParams<M>, signal?: AbortSignal, session?: LoginSession, browser?: PluginBrowserCall, host?: PluginHostAccess, gate?: PluginSendGate): Promise<PluginResult<M>> {
    if (this.stopped) return Promise.reject(new SourceError('request-failed', '插件已停止'))
    const controller = new AbortController()
    this.controllers.add(controller)
    const abort = AbortSignal.any([controller.signal, ...(signal ? [signal] : []), ...(method === 'background' ? [] : [AbortSignal.timeout(method === 'login' ? 15 * 60_000 : method === 'checkinClaim' ? CLAIM_MS : hostCalls.has(method) ? 60_000 : 120_000)])])
    const result = this.start(method, params, abort, session, browser, hostCalls.has(method) ? host : undefined, gate)
    this.calls.add(result)
    void result.finally(() => { this.controllers.delete(controller); this.calls.delete(result) }).catch(() => {})
    return result
  }

  // The wait for a slot is part of the call's time, but for a claim's.
  private async start<M extends PluginMethod>(method: M, params: PluginParams<M>, signal: AbortSignal, session?: LoginSession, browser?: PluginBrowserCall, host?: PluginHostAccess, gate?: PluginSendGate): Promise<PluginResult<M>> {
    const recording = this.runs.record(this.manifest.id, method, params)
    // A login's own: what the user typed, then the credential it became.
    const learned: string[] = []
    const asking = session && { ...session, prompt: async (prompt: LoginPrompt) => {
      const answer = await session.prompt(prompt)
      if (prompt.kind === 'secret') learned.push(answer)
      return answer
    } }
    const mask = (text: string) => masked(text, [...carriedSecrets(params), ...learned, ...this.secrets(), ...this.manifest.env.flatMap((name) => this.env[name] ?? [])])
    let release: (() => void) | undefined
    try {
      release = await this.slots.acquire(method, method === 'checkinClaim' ? AbortSignal.any([signal, AbortSignal.timeout(CLAIM_WAIT_MS)]) : signal)
      recording.started()
      const result = await this.invoke(method, params, signal, { recording, mask, exited: release }, asking, browser, host, gate)
      if (method === 'login') learned.push(...carriedSecrets(result))
      if (method === 'renewCredential') learned.push(...carriedSecrets({ credential: result ?? undefined }))
      recording.ended('ok', undefined, mask)
      return result
    } catch (error) {
      recording.ended(error instanceof PluginCallEnded ? error.outcome : 'failed', error instanceof Error ? error.message : String(error), mask)
      throw error
    } finally { release?.() }
  }

  // exited: the process is gone, which can come before the call settles: something it started may
  // still hold its output open.
  private invoke<M extends PluginMethod>(method: M, params: PluginParams<M>, signal: AbortSignal, { recording, mask, exited }: { recording: PluginRunRecording; mask: (text: string) => string; exited: () => void }, session?: LoginSession, browser?: PluginBrowserCall, host?: PluginHostAccess, gate?: PluginSendGate): Promise<PluginResult<M>> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new PluginCallEnded('cancelled', '插件调用已取消')); return }
      const stays = method === 'background'
      const child = spawn(process.execPath, [...(stays ? [`--max-old-space-size=${PLUGIN_BACKGROUND_HEAP_MB}`] : []), this.main], {
        cwd: dirname(this.main), env: pluginEnvironment(this.manifest.env, this.env),
        shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe']
      })
      let chunks: Buffer[] = []
      let buffered = 0
      let bytes = 0
      let stderrBytes = 0
      let handshaken = false
      let answering = false
      let preparing = false
      let closed = false
      let running: ReturnType<typeof setTimeout> | undefined
      const promptIds = new Set<string>()
      const browserIds = new Set<string>()
      let browsing = false
      const hostIds = new Set<string>()
      let hostTimes: number[] = []
      let lastError = ''
      let hosting = 0
      let outcome: { value: PluginResult<M> } | { error: Error } | undefined
      let force: ReturnType<typeof setTimeout> | undefined
      const kill = (hard: boolean) => {
        if (!child.pid) return
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
        } else {
          try { process.kill(-child.pid, hard ? 'SIGKILL' : 'SIGTERM') } catch { /* Already exited. */ }
        }
      }
      const finish = (next: NonNullable<typeof outcome>) => {
        if (outcome) return
        outcome = next
        clearTimeout(handshakeTimer)
        clearTimeout(running)
        signal.removeEventListener('abort', cancel)
        child.stdin.end()
        // The end of its input is how a process that stays is told to stop, with time to tidy up.
        if (stays && signal.aborted) force = setTimeout(() => {
          kill(false)
          force = setTimeout(() => kill(true), 500)
        }, PLUGIN_BACKGROUND_STOP_MS + BACKGROUND_STOP_MARGIN_MS)
        else {
          kill(false)
          force = setTimeout(() => kill(true), 500)
          force.unref()
        }
      }
      const fail = (message: string) => finish({ error: new SourceError('request-failed', message) })
      const cancel = () => finish({ error: timedOut(signal) ? new PluginCallEnded('timeout', '插件调用超时') : new PluginCallEnded('cancelled', '插件调用已取消') })
      const send = (message: unknown) => { if (!outcome) child.stdin.write(`${JSON.stringify(message)}\n`) }
      const handshakeTimer = setTimeout(() => finish({ error: new PluginCallEnded('timeout', '插件握手超时') }), 5000)
      signal.addEventListener('abort', cancel, { once: true })
      child.stdin.on('error', () => fail('插件输入已关闭'))
      child.on('error', () => fail('无法启动插件进程'))
      child.on('exit', () => {
        exited()
        // What it started goes with it: one still holding its output or its port would keep the next from starting.
        if (stays && process.platform !== 'win32') kill(true)
      })
      if (stays && child.pid) recording.running(child.pid)
      let logged = 0
      const stderr = stderrLines((line) => {
        recording.line(line)
        if (/^(?:Uncaught )?\w*Error\b.*: /.test(line)) lastError = line
        if (logged++ < LOGGED_LINES) this.log(line)
      }, stays ? Infinity : undefined, mask)
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.length
        if (stderrBytes > MAX_OUTPUT && !stays) fail('插件日志超出大小限制')
        else stderr.write(chunk)
      })
      child.stderr.on('end', () => stderr.end())
      child.stdout.on('data', (chunk: Buffer) => {
        if (outcome) return
        // Of one that stays, only the message being written is held.
        bytes = stays ? buffered + chunk.length : bytes + chunk.length
        if (bytes > (method === 'fetch' && handshaken ? 72 * 1024 * 1024 : method === 'image' && handshaken ? 16 * 1024 * 1024 : MAX_OUTPUT)) { fail('插件输出超出大小限制'); return }
        let at = 0
        while (at < chunk.length && !outcome) {
          const end = chunk.indexOf(10, at)
          const part = chunk.subarray(at, end < 0 ? chunk.length : end)
          chunks.push(part)
          buffered += part.length
          if (end < 0) break
          const line = Buffer.concat(chunks, buffered).toString('utf8')
          chunks = []
          buffered = 0
          at = end + 1
          try {
            // Nothing was asked of it yet, so nothing it says is an answer.
            if (preparing) throw new Error('message before the call')
            const message = PluginMessage.parse(JSON.parse(line))
            if (message.type === 'browser') {
              if (!handshaken || method !== 'page' || !browser || browsing || browserIds.has(message.id) || browserIds.size >= 16) throw new Error('invalid browser callback')
              browserIds.add(message.id)
              browsing = true
              void browser(message.request, signal).then((result) => {
                browsing = false
                send({ type: 'browserResult', id: message.id, result: PluginBrowserResult.parse(result) })
              }, (error: unknown) => {
                browsing = false
                send({ type: 'browserResult', id: message.id, error: error instanceof Error ? error.message.slice(0, 2000) : '浏览器请求失败，请检查登录状态或重新打开 Antumi' })
              }).catch(() => fail('无效的浏览器响应'))
              continue
            }
            if (message.type === 'host') {
              if (!handshaken || !host || hostIds.has(message.id) || hosting >= MAX_PLUGIN_HOST_IN_FLIGHT || hostIds.size >= MAX_PLUGIN_HOST_PER_CALL) throw new Error('invalid host call')
              if (stays) {
                const { admitted, times } = admit(hostTimes, Date.now(), MAX_PLUGIN_BACKGROUND_HOST_PER_MINUTE, 60_000)
                hostTimes = times
                if (!admitted) {
                  send({ type: 'hostResult', id: message.id, error: { code: 'rate-limited', message: `一直运行的后台每分钟最多 ${MAX_PLUGIN_BACKGROUND_HOST_PER_MINUTE} 个宿主调用` } })
                  continue
                }
              } else hostIds.add(message.id)
              hosting += 1
              void host.call(message.method, message.params, signal).then((answer) => {
                hosting -= 1
                send({ type: 'hostResult', id: message.id, ...answer })
              }, () => {
                hosting -= 1
                send({ type: 'hostResult', id: message.id, error: { code: 'failed', message: '宿主调用失败' } })
              })
              continue
            }
            if (message.type === 'notify' || message.type === 'prompt') {
              if (!handshaken || method !== 'login' || !session) throw new Error('callback outside login')
              if (message.type === 'notify') { session.notify(message.notice); continue }
              if (answering || promptIds.has(message.id) || promptIds.size >= 32) throw new Error('invalid prompt')
              promptIds.add(message.id)
              answering = true
              void session.prompt(message.prompt).then((value) => {
                answering = false
                send({ type: 'answer', id: message.id, value })
              }, () => fail('插件登录已取消'))
              continue
            }
            if (message.id !== (handshaken ? 'call' : 'hello') || answering || browsing) throw new Error('unexpected response')
            if (message.type === 'error') {
              finish({ error: new SourceError(message.error.code, message.error.message) })
              break
            }
            if (!handshaken) {
              const hello = pluginSchemas.handshake.result.parse(message.result)
              const expected = this.manifest.contributes.sources.map((source) => source.id).sort()
              const pages = this.manifest.contributes.pages.map((page) => page.id).sort()
              if (hello.id !== this.manifest.id || hello.version !== this.manifest.version || JSON.stringify([...hello.sources].sort()) !== JSON.stringify(expected) || JSON.stringify([...hello.pages].sort()) !== JSON.stringify(pages)) throw new Error('manifest mismatch')
              clearTimeout(handshakeTimer)
              const first = this.announced === undefined
              const declared = this.manifest.contributes.events ?? []
              this.handledEvents = hello.events ? declared.filter((name) => hello.events?.includes(name)) : declared
              this.announced = hello.features ?? []
              if (first) {
                try { this.onAnnounced?.() } catch (error) { this.log(`learning what it answers failed: ${error instanceof Error ? error.message : String(error)}`) }
              }
              if (method === 'handshake') finish({ value: pluginSchemas[method].result.parse(message.result) })
              // Its SDK predates the method: sending it would only break the protocol.
              else if (answeredMethods.has(method) && !hello.features?.includes(method)) finish({ error: new SourceError('request-failed', `插件不支持 ${method} 调用，请更新插件`) })
              else {
                handshaken = true
                const call = { type: 'call', id: 'call', method, params: pluginSchemas[method].params.parse(params) }
                if (!gate) { send(call); continue }
                preparing = true
                void gate.prepare().then(() => {
                  preparing = false
                  if (outcome || closed) return
                  if (method === 'checkinClaim') running = setTimeout(() => finish({ error: new PluginCallEnded('timeout', '插件调用超时') }), CLAIM_RUN_MS)
                  gate.sending()
                  send(call)
                }).catch((error: unknown) => finish({ error: error instanceof Error ? error : new Error(String(error)) }))
              }
            } else if (method === 'view') {
              // A view is the plugin author's to fix: say what is wrong with it.
              const view = pluginSchemas.view.result.safeParse(message.result)
              if (view.success) finish({ value: pluginSchemas[method].result.parse(view.data) })
              else fail(`插件返回的视图无效：${view.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || 'view'}: ${issue.message}`).join('; ').slice(0, 500)}`)
            } else finish({ value: pluginSchemas[method].result.parse(message.result) })
          } catch { fail('插件返回了无效的协议消息') }
        }
      })
      child.on('close', () => {
        closed = true
        clearTimeout(running)
        clearTimeout(handshakeTimer)
        clearTimeout(force)
        signal.removeEventListener('abort', cancel)
        if (!outcome) reject(new SourceError('request-failed', stays ? lastError || `后台进程退出了（${child.exitCode === null ? `信号 ${child.signalCode ?? '未知'}` : `代码 ${child.exitCode}`}）` : '插件在返回结果前退出'))
        else if ('error' in outcome) reject(outcome.error)
        else resolve(outcome.value)
      })
      const features = [...(browser ? ['browser-sessions', 'browser-binary'] : []), ...(host ? [PLUGIN_HOST_FEATURE] : [])]
      send({ type: 'call', id: 'hello', method: 'handshake', params: { protocolVersion: PLUGIN_PROTOCOL_VERSION, ...(features.length > 0 ? { features } : {}), ...(host ? { hostMethods: [...host.methods] } : {}) } })
    })
  }

  async providers(): Promise<SourceProvider[]> {
    await this.call('handshake', { protocolVersion: PLUGIN_PROTOCOL_VERSION })
    const credentials = new Map<string, SourceCredential | null>()
    for (const source of this.manifest.contributes.sources) credentials.set(source.id, await this.call('envCredential', { source: source.id }, AbortSignal.timeout(10_000)))
    return this.sourceProviders(credentials)
  }

  // Without starting the plugin: for one whose handshake already passed and that reads no
  // environment, so it has no credential to find there. Each call still handshakes.
  deferredProviders(): SourceProvider[] {
    if (this.manifest.env.length > 0) throw new Error('声明了环境变量的插件需要在启动时读取凭据')
    return this.sourceProviders(new Map())
  }

  private sourceProviders(credentials: ReadonlyMap<string, SourceCredential | null>): SourceProvider[] {
    const providers: SourceProvider[] = []
    for (const source of this.manifest.contributes.sources) {
      const credential = credentials.get(source.id) ?? null
      const timed = () => AbortSignal.timeout(20_000)
      providers.push({
        ...source,
        ...(source.commentSync === 1 ? {
          comments: (settings, credential, key, signal, options) => this.call('comments', { source: source.id, settings, credential, key, ...options }, signal),
          image: async (settings, credential, key, id, signal) => {
            const image = await this.call('image', { source: source.id, settings, credential, key, id }, signal)
            return { name: image.name, bytes: Buffer.from(image.base64, 'base64') }
          }
        } satisfies Partial<SourceProvider> : {}),
        ...(source.writeback === 1 ? {
          transitions: (settings, credential, key, signal) => this.call('transitions', { source: source.id, settings, credential, key }, signal),
          transition: (settings, credential, key, id, signal, values) => this.call('transition', { source: source.id, settings, credential, key, id, ...(values ? { values } : {}) }, signal),
          ...(source.writebackComment === false ? {} : { comment: (settings: SourceSettings, credential: SourceCredential, key: string, { mentions, ...comment }: { markdown: string; writeId: string; mentions?: readonly SourceUser[] }, signal: AbortSignal) => this.call('comment', { source: source.id, settings, credential, key, ...comment, ...(mentions?.length && source.commentMentions === 1 ? { mentions: [...mentions] } : {}) }, signal) })
        } satisfies Partial<SourceProvider> : {}),
        ...(source.credentialRenewal === 1 ? { renewCredential: (settings: SourceSettings, credential: SourceCredential, signal: AbortSignal) => this.call('renewCredential', { source: source.id, settings, credential }, signal) } : {}),
        envCredential: () => credential,
        normalizeSettings: (settings) => this.call('normalizeSettings', { source: source.id, settings }, timed()),
        normalizeKey: (key) => this.call('normalizeKey', { source: source.id, key }, timed()),
        login: (session, settings, signal) => this.call('login', { source: source.id, settings }, signal, session),
        list: (settings, credential, signal) => this.call('list', { source: source.id, settings, credential }, signal),
        fetch: async (settings, credential, key, signal, options) => {
          const detail = await this.call('fetch', { source: source.id, settings, credential, key, ...(options?.images === false ? { images: false } : {}) }, signal)
          return { ...detail, images: detail.images?.map((image) => ({ name: image.name, bytes: Buffer.from(image.base64, 'base64') })) }
        }
      })
    }
    return providers
  }
}
