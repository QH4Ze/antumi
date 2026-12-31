import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { codebuddyCatalog, codebuddyInstallation, detectCodebuddy } from './codebuddy-cli'
import { codebuddy } from './codebuddy-adapter'
import { codebuddyAuthDir } from './codebuddy-account'
import { writeTestNodeCommand } from '../../test-node-command'

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'antumi-codebuddy-cli-'))
  vi.spyOn(os, 'homedir').mockReturnValue(root)
  vi.stubEnv('HOME', root)
  vi.stubEnv('USERPROFILE', root)
  vi.stubEnv('CODEBUDDY_API_KEY', '')
  vi.stubEnv('CODEBUDDY_AUTH_TOKEN', undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('CodeBuddy Code CLI', () => {
  it('tells missing, unresponsive, signed-out and signed-in executables apart', async () => {
    expect(await detectCodebuddy(root, process.platform)).toEqual({ status: 'missing', version: null, path: null, signedIn: null })
    const command = writeTestNodeCommand(root, 'codebuddy', 'process.exit(1)')
    expect(await detectCodebuddy(root, process.platform)).toEqual({ status: 'unknown', version: null, path: command, signedIn: null, problem: 'probe-failed' })
    writeTestNodeCommand(root, 'codebuddy', "console.log('2.185.0')")
    expect(await detectCodebuddy(root, process.platform)).toEqual({ status: 'ok', version: '2.185.0', path: command, signedIn: false })
    vi.stubEnv('CODEBUDDY_API_KEY', 'cb-env-key')
    expect(await detectCodebuddy(root, process.platform)).toEqual({ status: 'ok', version: '2.185.0', path: command, signedIn: true })
    vi.stubEnv('CODEBUDDY_API_KEY', '')
    const auth = codebuddyAuthDir(process.platform, root)
    mkdirSync(auth, { recursive: true })
    writeFileSync(path.join(auth, 'Tencent-Cloud.coding-copilot.info'), '')
    expect(await detectCodebuddy(root, process.platform)).toEqual({ status: 'ok', version: '2.185.0', path: command, signedIn: true })
  }, 15_000)

  it('reads the version of a CLI that waits for the end of redirected input', async () => {
    const command = writeTestNodeCommand(root, 'codebuddy', "process.stdin.on('end', () => console.log('2.188.1')); process.stdin.resume()")
    expect(await detectCodebuddy(root, process.platform)).toMatchObject({ status: 'ok', version: '2.188.1', path: command })
  }, 15_000)

  it('offers the official npm package, starts ACP with the other folders on its command line and finds its user skills', () => {
    expect(codebuddyInstallation('win32')).toMatchObject({ shell: 'powershell', command: 'npm install -g @tencent-ai/codebuddy-code' })
    expect(codebuddyInstallation('darwin').shell).toBe('bash')
    expect(codebuddy.command({ providerSessionId: null, resume: false, handoffPath: null, extraProjects: [] })).toEqual({ command: 'codebuddy', args: ['--acp'] })
    expect(codebuddy.globalSkillDirs?.({ CODEBUDDY_CONFIG_DIR: '/cb' })).toEqual([path.join('/cb', 'skills')])
    expect(codebuddy.globalSkillDirs?.({})).toEqual([path.join(os.homedir(), '.codebuddy', 'skills')])
    expect(codebuddy.command({ providerSessionId: null, resume: false, handoffPath: null, extraProjects: ['/other'], references: ['/refs', '/other'], knowledgeBase: { path: '/vault', write: false } }))
      .toEqual({ command: 'codebuddy', args: ['--acp', '--add-dir', '/other', '--add-dir', '/refs', '--add-dir', '/vault'] })
  })

  it('starts without its own memory when it runs as an agent, beside an account it signs in as', () => {
    const base = { providerSessionId: null, resume: false, handoffPath: null, extraProjects: [] }
    expect(codebuddy.command({ ...base, nativeMemory: 'off' }).env).toEqual({ CODEBUDDY_DISABLE_AUTO_MEMORY: '1', CODEBUDDY_MEMORY_EXTRACTION_DISABLED: '1' })
    expect(codebuddy.command({ ...base, nativeMemory: 'off', account: { id: 'a', env: { CODEBUDDY_CONFIG_DIR: '/acct' } } }).env)
      .toEqual({ CODEBUDDY_CONFIG_DIR: '/acct', CODEBUDDY_DISABLE_AUTO_MEMORY: '1', CODEBUDDY_MEMORY_EXTRACTION_DISABLED: '1' })
  })
})

// A stand-in for the CLI, on PATH: it writes what it was started with to a file, and lists models only for a login or a key.
describe('CodeBuddy’s model list is asked with the account it runs as', () => {
  it('starts the probe with the account’s own variables, isolated or not, so an account signed in in the browser lists its models', async () => {
    const bin = path.join(root, 'bin')
    mkdirSync(bin)
    const seen = path.join(root, 'env.json')
    writeTestNodeCommand(bin, 'codebuddy', `
const fs = require('fs')
const env = process.env
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ token: env.CODEBUDDY_AUTH_TOKEN ?? null, key: env.CODEBUDDY_API_KEY ?? null, site: env.CODEBUDDY_INTERNET_ENVIRONMENT ?? null, config: env.CODEBUDDY_CONFIG_DIR ?? null }))
const signedIn = Boolean(env.CODEBUDDY_AUTH_TOKEN || env.CODEBUDDY_API_KEY)
let buffer = ''
process.stdin.on('data', (chunk) => {
  buffer += chunk
  for (;;) {
    const at = buffer.indexOf('\\n')
    if (at < 0) return
    const line = buffer.slice(0, at)
    buffer = buffer.slice(at + 1)
    if (!line.trim()) continue
    const message = JSON.parse(line)
    if (message.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } }) + '\\n')
    if (message.method === 'session/new') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { sessionId: 's', models: signedIn ? { currentModelId: 'glm', availableModels: [{ modelId: 'glm', name: 'GLM' }] } : { availableModels: [] } } }) + '\\n')
  }
})
setTimeout(() => process.exit(0), 8000).unref()
`)
    vi.stubEnv('PATH', bin + path.delimiter + (process.env.PATH ?? ''))
    const env = { CODEBUDDY_AUTH_TOKEN: 'tok', CODEBUDDY_API_KEY: '', CODEBUDDY_INTERNET_ENVIRONMENT: 'internal', CODEBUDDY_CONFIG_DIR: path.join(root, 'home') }
    const shared = await codebuddyCatalog(root, { id: 'acct', env })
    expect(shared?.models.map((model) => model.id)).toEqual(['glm'])
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({ token: 'tok', key: '', site: 'internal', config: path.join(root, 'home') })
    const sessions = path.join(root, 'sessions')
    mkdirSync(sessions)
    const isolated = await codebuddyCatalog(sessions, { id: 'acct', env }, true)
    expect(isolated?.models.map((model) => model.id)).toEqual(['glm'])
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toMatchObject({ token: 'tok', config: path.join(root, 'agent-homes', 'codebuddy', 'acct') })
    const keyEnv = { CODEBUDDY_API_KEY: 'test-key', CODEBUDDY_INTERNET_ENVIRONMENT: 'public', CODEBUDDY_CONFIG_DIR: path.join(root, 'keyed-home') }
    const keyed = await codebuddyCatalog(root, { id: 'keyed', env: keyEnv })
    expect(keyed?.models.map((model) => model.id)).toEqual(['glm'])
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({ token: null, key: 'test-key', site: 'public', config: path.join(root, 'keyed-home') })
    // The user's own terminal sign-in has no account: nothing is added, and this stand-in, signed out, lists none.
    await expect(codebuddyCatalog(root)).rejects.toMatchObject({ reason: 'chat-catalog-failed' })
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toMatchObject({ token: null, key: '' })
  }, 60_000)
})
