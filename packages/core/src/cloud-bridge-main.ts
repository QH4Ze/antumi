import { spawn, type ChildProcess } from 'node:child_process'
import readline from 'node:readline'
import { launchFile, nodeLaunchHost } from '@antumi/protocol/node'
import { CLOUD_BRIDGE_CONFIG_ENV, type CloudBridgeConfig } from './cloud-bridge-command'
import { buildCloudCliInvocation, isClaudeStreamFlagConflict, normalizeCloudLine, type CloudBridgeInbound, type CloudBridgeOutbound } from './cloud-bridge'

function emit(frame: CloudBridgeOutbound): void {
  process.stdout.write(`${JSON.stringify(frame)}\n`)
}

function parseConfig(): CloudBridgeConfig {
  const raw = process.env[CLOUD_BRIDGE_CONFIG_ENV]
  if (!raw) throw new Error(`${CLOUD_BRIDGE_CONFIG_ENV} is not set`)
  return JSON.parse(raw) as CloudBridgeConfig
}

const config = parseConfig()
let sessionId: string | null = config.resume ?? null
let currentModel: string | null = config.model ?? null
let currentEffort: string | null = config.effort ?? null
let currentMode: string | null = config.permissionMode ?? null
let activeChild: ChildProcess | null = null
let activeCancelled = false

function runChild(
  executable: string,
  args: string[],
  stdinText: string | undefined,
  turnId: string
): Promise<{ code: number | null; stderr: string; hadOutput: boolean }> {
  return new Promise((resolve) => {
    const launched = launchFile(executable, args, process.env, nodeLaunchHost)
    const child = spawn(launched.file, launched.args, {
      cwd: process.cwd(),
      env: launched.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    activeChild = child
    let stderr = ''
    let hadOutput = false
    let buf = ''

    const flushLine = (line: string) => {
      const events = normalizeCloudLine(config.kind, turnId, line)
      for (const event of events) {
        if (event.type === 'bridge.session') sessionId = event.sessionId
        if (event.type !== 'bridge.session') hadOutput = true
        emit(event)
      }
    }

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      buf += chunk
      let idx = buf.indexOf('\n')
      while (idx !== -1) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 1)
        flushLine(line)
        idx = buf.indexOf('\n')
      }
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', (error) => {
      if (activeChild === child) activeChild = null
      resolve({ code: null, stderr: error.message, hadOutput })
    })
    child.on('close', (code) => {
      if (buf.trim()) flushLine(buf)
      if (activeChild === child) activeChild = null
      resolve({ code, stderr, hadOutput })
    })
    child.stdin?.on('error', () => {})
    if (stdinText !== undefined) child.stdin?.end(stdinText)
    else child.stdin?.end()
  })
}

async function handleTurn(turnId: string, text: string, model?: string | null, effort?: string | null, permissionMode?: string | null): Promise<void> {
  if (model !== undefined) currentModel = model
  if (effort !== undefined) currentEffort = effort
  if (permissionMode !== undefined) currentMode = permissionMode
  activeCancelled = false

  const invocation = buildCloudCliInvocation({
    kind: config.kind,
    executable: config.executable,
    environmentId: config.environmentId,
    sessionId,
    text,
    model: currentModel,
    effort: currentEffort,
    permissionMode: currentMode,
    allowBypass: config.allowBypass,
    instructions: config.instructions
  })

  let result = await runChild(invocation.executable, invocation.args, invocation.stdinText, turnId)
  if (!activeCancelled && result.code !== 0 && !result.hadOutput && invocation.fallback && isClaudeStreamFlagConflict(result.stderr)) {
    result = await runChild(invocation.fallback.executable, invocation.fallback.args, invocation.fallback.stdinText, turnId)
  }

  if (activeCancelled) {
    emit({ type: 'bridge.turn_done', turnId, ok: false, cancelled: true })
    return
  }
  if (result.code === 0) {
    emit({ type: 'bridge.turn_done', turnId, ok: true })
    return
  }
  const error = result.stderr.trim() || `${config.executable} exited with code ${result.code ?? 'unknown'}`
  emit({ type: 'bridge.turn_done', turnId, ok: false, error })
}

let queue: Promise<void> = Promise.resolve()

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (raw) => {
  const trimmed = raw.trim()
  if (!trimmed) return
  let msg: CloudBridgeInbound
  try {
    msg = JSON.parse(trimmed) as CloudBridgeInbound
  } catch {
    return
  }
  if (msg.type === 'interrupt') {
    activeCancelled = true
    activeChild?.kill('SIGTERM')
    return
  }
  if (msg.type === 'option') {
    if (msg.option === 'model') currentModel = msg.value
    else if (msg.option === 'effort') currentEffort = msg.value
    else if (msg.option === 'permissionMode') currentMode = msg.value
    return
  }
  if (msg.type === 'turn') {
    queue = queue.then(() => handleTurn(msg.turnId, msg.text, msg.model, msg.effort, msg.permissionMode)).catch((error: unknown) => {
      emit({ type: 'bridge.turn_done', turnId: msg.turnId, ok: false, error: error instanceof Error ? error.message : String(error) })
    })
  }
})

rl.on('close', () => {
  activeCancelled = true
  activeChild?.kill('SIGTERM')
  process.exit(0)
})

emit({
  type: 'bridge.ready',
  kind: config.kind,
  sessionId,
  model: currentModel,
  effort: currentEffort,
  permissionMode: currentMode
})
