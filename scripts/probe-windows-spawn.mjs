// Finds where a child's arguments get lost on Windows (issue #979): starts the same programs with
// the same arguments from Antumi.exe (run as Node) and from node.exe, over a range of lengths.
//   node probe-windows-spawn.mjs [--antumi <Antumi.exe>] [--codex <codex.exe>] [--lengths 850,900]
//     [--repeat 20] [--codex-repeat 3] [--out <report.json>]
// Codex gets a throwaway CODEX_HOME and only an `initialize`: no sign-in, no model call.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const SELF = fileURLToPath(import.meta.url)
const WINDOWS = process.platform === 'win32'
const ECHO_MARK = 'probe-argv:'
const CODEX_TIMEOUT_MS = 20_000
const ECHO_TIMEOUT_MS = 10_000

// ---- What is started, and with what -------------------------------------------------------

const FILLERS = { ascii: 'abcdefghi ', mixed: '中文 "a" \\ b' }

// Arguments shaped as Antumi's are, padded until args.join(' ') is exactly `length` long.
function argsOf(leading, filler, length) {
  const build = (note) => [
    ...leading, 'app-server',
    '-c', 'mcp_servers.probe.command="C:\\\\Program Files\\\\probe\\\\probe.exe"',
    '-c', 'mcp_servers.probe.args=["C:\\\\测试 目录\\\\mcp.mjs","--conversation","probe"]',
    '-c', 'mcp_servers.probe.enabled=false',
    '-c', `developer_instructions=${JSON.stringify(note)}`
  ]
  const size = (note) => build(note).join(' ').length
  if (size('') > length) return null
  let note = ''
  for (let index = 0; ; index++) {
    const next = note + filler[index % filler.length]
    if (size(next) > length) break
    note = next
  }
  // An escaped character counts twice, so the last step may fall one short.
  while (size(note) < length) note += 'x'
  return build(note)
}

// As Antumi's daemon starts an agent (startPipe in packages/daemon/src/pipe-session.ts).
function start(file, args, cwd, env) {
  return spawn(file, args, { cwd, env: { ...process.env, ...env }, stdio: 'pipe', windowsHide: true })
}

function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
  if (WINDOWS) spawn(path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
  else child.kill()
}

// ---- One attempt --------------------------------------------------------------------------

function attempt(target, args, cwd, env) {
  return new Promise((resolve) => {
    const began = Date.now()
    const child = start(target.file, args, cwd, env)
    let stdout = ''
    let stderr = ''
    let answered = false
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; stop(child) }, target.kind === 'echo' ? ECHO_TIMEOUT_MS : CODEX_TIMEOUT_MS)
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk
      if (target.kind === 'codex' && !answered && stdout.includes('"userAgent"')) {
        answered = true
        child.stdin.end()
        setTimeout(() => stop(child), 1000)
      }
    })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => { stderr += String(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      const result = { pid: child.pid, ms: Date.now() - began, code, timedOut }
      if (target.kind === 'codex') return resolve({ ...result, ok: answered, ...(answered ? {} : { stderr: stderr.trim().slice(-500), stdout: stdout.slice(-300) }) })
      const at = stdout.indexOf(ECHO_MARK)
      const received = at === -1 ? null : JSON.parse(stdout.slice(at + ECHO_MARK.length))
      const ok = JSON.stringify(received) === JSON.stringify(args.slice(1))
      resolve({ ...result, ok, ...(ok ? {} : { received, stderr: stderr.trim().slice(-500) }) })
    })
    if (target.kind === 'codex') child.stdin.write(`${JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'antumi-probe', version: '1' } } })}\n`)
    else child.stdin.end()
  })
}

function powershell(script) {
  const file = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return { file, args: ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`] }
}

function ask(script) {
  if (!WINDOWS) return null
  const { file, args } = powershell(script)
  try {
    return execFileSync(file, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim() || null
  } catch (error) {
    return `failed: ${String(error).slice(0, 300)}`
  }
}

// What Windows itself says each codex.exe was started with. A failing one lives under a second, so
// the watch is already running when the attempt starts.
async function watched(run) {
  if (!WINDOWS) return { result: await run(), processes: null }
  const { file, args } = powershell("$seen=@{}; 'ready'; while($true){ Get-CimInstance Win32_Process -Filter 'Name=''codex.exe''' | ForEach-Object { if(-not $seen[$_.ProcessId]){ $seen[$_.ProcessId]=1; $_ | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress } }; Start-Sleep -Milliseconds 30 }")
  const watcher = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  let output = ''
  const ready = new Promise((resolve) => {
    watcher.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; if (output.includes('ready')) resolve() })
    watcher.on('error', resolve)
    watcher.on('close', resolve)
    setTimeout(resolve, 15_000).unref()
  })
  await ready
  // Those already running (the user's own) are listed first, and are not ours to report.
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const before = output.length
  const result = await run()
  await new Promise((resolve) => setTimeout(resolve, 500))
  watcher.kill()
  const processes = output.slice(before).split(/\r?\n/).filter((line) => line.startsWith('{')).flatMap((line) => {
    try { return [JSON.parse(line)] } catch { return [] }
  })
  // Codex started meanwhile by something else is left out, unless its own launcher (npm's) is ours.
  return { result, processes: processes.filter((each) => each.ProcessId === result.pid || each.ParentProcessId === result.pid) }
}

// ---- One launcher's whole run -------------------------------------------------------------

async function work(planFile) {
  const plan = JSON.parse(readFileSync(planFile, 'utf8'))
  const results = []
  for (const target of plan.targets) {
    const repeat = target.kind === 'echo' ? plan.repeat : plan.codexRepeat
    for (const [name, filler] of Object.entries(FILLERS)) {
      for (const length of plan.lengths) {
        const args = argsOf(target.leading, filler, length)
        if (!args) { results.push({ target: target.name, filler: name, length, skipped: 'shorter than the fixed arguments' }); continue }
        const failures = []
        for (let index = 0; index < repeat; index++) {
          const result = await attempt(target, args, plan.cwd, plan.env)
          if (!result.ok) failures.push(result)
        }
        const entry = { target: target.name, filler: name, length, runs: repeat, failed: failures.length }
        if (failures.length) {
          entry.firstFailure = failures[0]
          if (target.kind === 'codex') entry.watched = await watched(() => attempt(target, args, plan.cwd, plan.env))
        }
        results.push(entry)
        process.stderr.write(`${plan.launcher} -> ${target.name} ${name} ${length}: ${repeat - failures.length}/${repeat} ok\n`)
      }
    }
  }
  // Libraries another vendor put into this process: what security software hooks a launch with.
  const modules = ask(`Get-Process -Id ${process.pid} | Select-Object -ExpandProperty Modules | Where-Object { $_.Company -notlike 'Microsoft*' } | ForEach-Object { $_.FileName + ' | ' + $_.Company }`)
  writeFileSync(plan.resultFile, JSON.stringify({ execPath: process.execPath, versions: { node: process.versions.node, uv: process.versions.uv, electron: process.versions.electron }, otherVendorsModules: modules?.split(/\r?\n/) ?? null, results }))
}

// ---- The run --------------------------------------------------------------------------------

function where(name) {
  try {
    return execFileSync(WINDOWS ? 'where.exe' : 'which', WINDOWS ? [name] : ['-a', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).filter(Boolean)
  } catch {
    return []
  }
}

function findAntumi() {
  const running = ask('Get-Process Antumi -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path')
  if (running && existsSync(running)) return running
  return ['Antumi', '@antumidesktop'].map((name) => path.join(process.env.LOCALAPPDATA ?? '', 'Programs', name, 'Antumi.exe')).find((file) => existsSync(file)) ?? null
}

// codex.exe itself, and npm's launcher script where that is how Codex is installed.
function findCodex(found, given) {
  const script = found.map((file) => path.join(path.dirname(file), 'node_modules', '@openai', 'codex', 'bin', 'codex.js')).find((file) => existsSync(file)) ?? null
  if (given) return { exe: given, script }
  const direct = found.find((file) => (WINDOWS ? /\.exe$/i.test(file) : true))
  if (direct || !script) return { exe: direct ?? null, script }
  const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
  const pack = `codex-win32-${process.arch}`
  const root = path.resolve(script, '..', '..')
  const exe = [path.join(root, 'node_modules', '@openai', pack), path.join(root, '..', pack)].map((dir) => path.join(dir, 'vendor', triple, 'bin', 'codex.exe')).find((file) => existsSync(file)) ?? null
  return { exe, script }
}

function run(file, args, env) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
    child.on('error', (error) => resolve(String(error)))
    child.on('close', (code) => resolve(code))
  })
}

async function main() {
  const { values } = parseArgs({ options: { antumi: { type: 'string' }, codex: { type: 'string' }, lengths: { type: 'string' }, repeat: { type: 'string', default: '20' }, 'codex-repeat': { type: 'string', default: '3' }, out: { type: 'string', default: 'antumi-spawn-report.json' } } })
  if (process.versions.electron) throw new Error('Run this with node.exe; it starts Antumi.exe itself.')
  const lengths = values.lengths ? values.lengths.split(',').map(Number) : Array.from({ length: 19 }, (_, index) => 600 + index * 50)
  const repeat = Number(values.repeat)
  const codexRepeat = Number(values['codex-repeat'])
  if (![...lengths, repeat, codexRepeat].every((each) => Number.isInteger(each) && each > 0)) throw new Error('--lengths, --repeat and --codex-repeat take whole numbers above 0')
  const antumi = values.antumi ?? findAntumi()
  if (!antumi || !existsSync(antumi)) throw new Error('Antumi.exe not found: pass it with --antumi "<path>"')
  const codexOnPath = where('codex')
  const codex = findCodex(codexOnPath, values.codex)
  if (!codex.exe) console.error('codex.exe not found, testing without it; pass it with --codex "<path>"')

  const temp = mkdtempSync(path.join(os.tmpdir(), 'antumi-probe-'))
  try {
    const cwd = path.join(temp, '测试 目录')
    const codexHome = path.join(temp, 'codex-home')
    mkdirSync(cwd)
    mkdirSync(codexHome)
    const targets = [
      { name: 'echo', kind: 'echo', file: process.execPath, leading: [SELF, '--echo'] },
      ...(codex.exe ? [{ name: 'codex.exe', kind: 'codex', file: codex.exe, leading: [] }] : []),
      ...(codex.script ? [{ name: 'node codex.js', kind: 'codex', file: process.execPath, leading: [codex.script] }] : [])
    ]
    const launchers = {}
    for (const [launcher, file] of [['Antumi', antumi], ['node', process.execPath]]) {
      const planFile = path.join(temp, `${launcher}.json`)
      const resultFile = path.join(temp, `${launcher}-result.json`)
      // The daemon's children inherit ELECTRON_RUN_AS_NODE from it, so these do too.
      writeFileSync(planFile, JSON.stringify({ launcher, resultFile, cwd, targets, lengths, repeat, codexRepeat, env: { CODEX_HOME: codexHome } }))
      const code = await run(file, [SELF, '--worker', planFile], { ELECTRON_RUN_AS_NODE: '1' })
      launchers[launcher] = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : { failedToRun: code, file }
    }
    const report = {
      os: `${process.platform} ${process.arch} ${os.release()}`,
      codexOnPath,
      targets: targets.map(({ name, file, leading }) => ({ name, file, leading })),
      antivirus: ask('Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { $_.displayName }')?.split(/\r?\n/) ?? null,
      launchers
    }
    writeFileSync(values.out, `${JSON.stringify(hideHome(report), null, 2)}\n`)
    for (const [launcher, { results }] of Object.entries(launchers)) {
      const failed = results?.filter((each) => each.failed)
      console.log(`\n${launcher}: ${!results ? 'did not run' : failed.length ? '' : 'no failures'}`)
      for (const each of failed ?? []) console.log(`  ${each.target} ${each.filler} ${each.length}: ${each.failed}/${each.runs} failed`)
    }
    console.log(`\nReport: ${path.resolve(values.out)}`)
  } finally {
    // A Codex just stopped may still hold its files.
    try { rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch { console.error(`Could not remove ${temp}`) }
  }
}

// The user's folder names their account; every string in the report goes through this.
function hideHome(value) {
  if (typeof value === 'string') return value.replaceAll(os.homedir(), '~').replaceAll(os.homedir().replaceAll('\\', '\\\\'), '~').replace(/([\\/]Users[\\/]+)[^\\/"]+/gi, '$1<user>')
  if (Array.isArray(value)) return value.map(hideHome)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, hideHome(each)]))
  return value
}

const [mode] = process.argv.slice(2)
if (mode === '--echo') process.stdout.write(ECHO_MARK + JSON.stringify(process.argv.slice(2)))
else if (mode === '--worker') await work(process.argv[3])
else await main()
