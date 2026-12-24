import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'

const manager = process.env.npm_execpath
if (!manager) throw new Error('Run with pnpm verify:plugin-sdk')
const root = fileURLToPath(new URL('../', import.meta.url))
const directory = await mkdtemp(path.join(os.tmpdir(), 'antumi-sdk-consumer-'))
const command = (args, cwd) => {
  const script = /\.[cm]?js$/.test(manager)
  return execFileSync(script ? process.execPath : manager, script ? [manager, ...args] : args, { cwd, stdio: 'inherit' })
}
try {
  const sdk = path.join(root, 'packages/plugin-sdk')
  const { version } = JSON.parse(await readFile(path.join(sdk, 'package.json'), 'utf8'))
  const archive = path.join(directory, `antumi-plugin-sdk-${version}.tgz`)
  command(['pack', '--out', archive], sdk)
  // A copy of a template that depends on the packed SDK rather than npm's.
  const copy = async (template, name) => {
    const target = path.join(directory, name)
    await cp(path.join(root, 'templates', template), target, { recursive: true, filter: (file) => !['node_modules', 'dist'].includes(path.basename(file)) })
    const metadata = path.join(target, 'package.json')
    const pkg = JSON.parse(await readFile(metadata, 'utf8'))
    pkg.dependencies['@antumi/plugin-sdk'] = `file:${archive}`
    await writeFile(metadata, JSON.stringify(pkg, null, 2))
    return target
  }
  for (const template of ['event-plugin', 'view-plugin', 'page-plugin', 'checkin-plugin']) {
    const target = await copy(template, template)
    command(['install', '--ignore-scripts'], target)
    for (const step of ['typecheck', 'test', 'build']) command(['run', step], target)
  }
  const consumer = await copy('source-plugin', 'consumer')
  const configFile = path.join(consumer, 'tsconfig.json')
  const config = JSON.parse(await readFile(configFile, 'utf8'))
  config.compilerOptions.skipLibCheck = false
  config.include = ['src/main.ts', 'src/page.ts', 'src/testing.ts']
  await writeFile(configFile, JSON.stringify(config, null, 2))
  await writeFile(path.join(consumer, 'src/page.ts'), `import { connect, pageWorker, type PageFile, type PageHost, type PageTheme } from '@antumi/plugin-sdk/page'
import { runPlugin, type PluginPages } from '@antumi/plugin-sdk'
const pages: PluginPages = { dashboard: { echo: (params) => params } }
void runPlugin
void pages
export async function initialize(): Promise<PageHost> {
  const host = await connect()
  const theme: PageTheme = host.theme
  void theme
  host.onFile((file: PageFile | null) => { if (file) pageWorker('viewer.worker.js') })
  return host
}
`)
  // No test framework: testPlugin must work without one. The refusal is caught by its class, which
  // both entries must share.
  await writeFile(path.join(consumer, 'src/testing.ts'), `import assert from 'node:assert/strict'
import { PluginHostError, type PluginCommands } from '@antumi/plugin-sdk'
import { testPlugin, type TestPlugin } from '@antumi/plugin-sdk/testing'
const manifest = { id: 'test.packed', version: '1.0.0', engines: { antumi: '*' }, contributes: { commands: [{ id: 'count', title: 'Count' }] }, entry: { runtime: 'node', main: 'main.mjs' }, access: { antumi: [{ scope: 'tasks:read' }] } }
const commands: PluginCommands = {
  async count(_args, { host }) {
    await host.storage.set('ran', true)
    const { total } = await host.call('tasks.list', {})
    try { await host.call('agents.list', {}) } catch (error) {
      if (error instanceof PluginHostError) return { notice: total + ' ' + error.code }
    }
  }
}
const plugin: TestPlugin = testPlugin({ manifest, commands, answers: { 'tasks.list': () => ({ tasks: [], total: 3 }) } })
assert.deepEqual(await plugin.command('count'), { notice: '3 access-denied' })
assert.deepEqual(plugin.calls.map((call) => call.method), ['storage.set', 'tasks.list', 'agents.list'])
assert.equal(plugin.storage.get('ran'), true)
await assert.rejects(testPlugin({ manifest, commands }).command('count'), /tasks\\.list, which the test does not answer/)
`)
  command(['install', '--ignore-scripts'], consumer)
  command(['run', 'typecheck'], consumer)
  command(['run', 'test'], consumer)
  command(['run', 'build'], consumer)
  assert.doesNotMatch(await readFile(path.join(consumer, 'dist/plugin/main.mjs'), 'utf8'), /testPlugin/)
  command(['exec', 'esbuild', 'src/testing.ts', '--bundle', '--packages=external', '--platform=node', '--format=esm', '--target=node22', '--outfile=dist/testing.mjs'], consumer)
  execFileSync(process.execPath, [path.join(consumer, 'dist/testing.mjs')], { stdio: 'inherit' })
  await writeFile(path.join(consumer, 'src/browser.ts'), `import { connect } from '@antumi/plugin-sdk/page'
void connect()
`)
  command(['exec', 'esbuild', 'src/browser.ts', '--bundle', '--platform=browser', '--format=iife', '--outfile=dist/page.js'], consumer)
  const browser = await readFile(path.join(consumer, 'dist/page.js'), 'utf8')
  assert.doesNotMatch(browser, /(?:from|require\()\s*['"](?:zod|node:)/)
  assert.match(browser, /antumiPluginPage/)
  const pageEntry = await import(pathToFileURL(path.join(consumer, 'node_modules/@antumi/plugin-sdk/dist/page.js')).href)
  assert.equal(typeof pageEntry.connect, 'function')
  assert.equal(typeof pageEntry.pageWorker, 'function')
  const child = spawn(process.execPath, [path.join(consumer, 'dist/plugin/main.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const timeout = setTimeout(() => child.kill(), 10_000)
  const send = (method, params) => child.stdin.write(`${JSON.stringify({ type: 'call', id: method, method, params })}\n`)
  const next = async () => {
    const line = await lines.next()
    if (line.done) throw new Error('Plugin exited before answering')
    return JSON.parse(line.value)
  }
  try {
    send('handshake', { protocolVersion: 1 })
    assert.equal((await next()).result.protocolVersion, 1)
    send('fetch', { source: 'example', key: 'EX-1', settings: {}, credential: { kind: 'none', payload: {} } })
    const message = await next()
    assert.equal(message.type, 'result')
    assert.equal(message.result.key, 'EX-1')
    assert.match(message.result.markdown, /Example issue/)
    process.stdout.write('Packed SDK: independent NodeNext typecheck, template tests, browser IIFE, all entry imports, testing entry, build and protocol smoke passed.\n')
  } finally { clearTimeout(timeout); child.stdin.end(); child.kill() }
} finally { await rm(directory, { recursive: true, force: true }) }
