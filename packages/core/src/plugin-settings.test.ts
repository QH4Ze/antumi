import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginSettingField, type PluginManifest } from '@antumi/protocol'
import { CredentialStore } from './credential-store'
import { backendService, pluginFixture } from './plugin-fixtures'
import { PluginSettingsStore } from './plugin-settings'

const page = { id: 'demo', label: 'Demo', entry: 'page/index.html' }
const fields = [
  { key: 'webhook', type: 'url', label: '机器人地址', required: true },
  { key: 'token', type: 'secret', label: '密钥', required: true },
  { key: 'loud', type: 'boolean', label: '提醒', required: false, default: true },
  { key: 'channel', type: 'select', label: '频道', required: false, options: [{ value: 'dev', label: 'Dev' }, { value: 'ops', label: 'Ops' }], default: 'dev' }
]

describe('plugin settings', () => {
  let root: string
  let backend: Awaited<ReturnType<typeof backendService>>
  const open = (version = '0.23.4-beta.4') => backendService(root, {}, undefined, version)
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'antumi-plugin-settings-'))
    backend = await open()
  })
  afterEach(async () => { await backend.close(); await rm(root, { recursive: true, force: true }) })

  const install = async (version = '1.0.0', settings: unknown[] = fields, antumi = '>=0.23.4-beta.4') => {
    const from = path.join(root, `input-${version}`)
    await pluginFixture(from, { source: null, version, pages: [page], behavior: { echoContext: true }, extra: { contributes: { settings }, engines: { antumi } } })
    return backend.plugins.install({ kind: 'local', path: from })
  }
  const context = async (id: string) => (await backend.plugins.pageCall(id, 'demo', 'echo', null, undefined, 'zh-CN')).result

  it('starts from the defaults and says what is missing', async () => {
    const info = await install()
    expect(info).toMatchObject({ settings: [{ key: 'webhook' }, { key: 'token' }, { key: 'loud' }, { key: 'channel' }], settingsMissing: true })
    expect(backend.plugins.settings(info.id)).toEqual({ fields: info.settings, values: { loud: true, channel: 'dev' }, secrets: { token: false } })
    expect(await context(info.id)).toMatchObject({ settings: { loud: true, channel: 'dev' }, secrets: {}, locale: 'zh-CN' })
  })

  it('validates what is saved against the fields', async () => {
    const { id } = await install()
    const valid = { webhook: 'https://hooks.example.test/1', token: 's3cret' }
    for (const values of [{ ...valid, webhook: 'not a url' }, { ...valid, channel: 'qa' }, { ...valid, loud: 'yes' }, { ...valid, token: true }, { ...valid, unknown: 'x' }, { webhook: valid.webhook }, { ...valid, webhook: null }]) {
      await expect(backend.plugins.saveSettings(id, values)).rejects.toMatchObject({ reason: 'plugin-failed' })
    }
    expect(backend.plugins.settings(id).secrets).toEqual({ token: false })
    await expect(backend.plugins.saveSettings(id, { ...valid, loud: false, channel: 'ops' })).resolves.toEqual({ fields: expect.any(Array), values: { webhook: valid.webhook, loud: false, channel: 'ops' }, secrets: { token: true } })
    expect(backend.plugins.list()[0]).not.toHaveProperty('settingsMissing')
  })

  it('keeps a secret when it is left out, replaces it, clears it, and never shows it back', async () => {
    const { id } = await install()
    await backend.plugins.saveSettings(id, { webhook: 'https://hooks.example.test/1', token: 'first' })
    await backend.plugins.saveSettings(id, { loud: false })
    expect(await context(id)).toMatchObject({ settings: { webhook: 'https://hooks.example.test/1', loud: false }, secrets: { token: 'first' } })
    await backend.plugins.saveSettings(id, { token: 'second' })
    expect(await context(id)).toMatchObject({ secrets: { token: 'second' } })
    expect(JSON.stringify(backend.plugins.settings(id))).not.toContain('second')
    expect(await readFile(path.join(root, 'plugin-settings.json'), 'utf8')).not.toContain('second')
    // A required secret cannot be cleared; null resets a value to its default.
    await expect(backend.plugins.saveSettings(id, { token: null })).rejects.toThrow('必填')
    await backend.plugins.saveSettings(id, { loud: null })
    expect(backend.plugins.settings(id).values.loud).toBe(true)
    // Secrets live in the credential store, read back by a fresh one.
    const credentials = new CredentialStore(path.join(root, 'credentials.json'))
    await credentials.load()
    expect(credentials.get('plugin-settings', id)?.payload).toEqual({ token: 'second' })
  })

  it('clears the secrets when the setting they are bound to changes, but for one the same save gives', async () => {
    const { id } = await install('1.0.0', [{ ...fields[0], required: false, bindsCredential: true, default: 'https://a.example.test' }, { ...fields[1], required: false }, { key: 'pin', type: 'secret', label: 'PIN', required: false }, fields[2]])
    await backend.plugins.saveSettings(id, { token: 'first', pin: '1234' })
    // The value stays the same: another setting, the bound one sent again, or its default spelt out.
    await backend.plugins.saveSettings(id, { loud: false })
    await backend.plugins.saveSettings(id, { webhook: 'https://a.example.test' })
    await backend.plugins.saveSettings(id, { webhook: null })
    expect(await context(id)).toMatchObject({ secrets: { token: 'first', pin: '1234' } })
    // Changed together with one new secret: that one is kept, the other goes.
    expect(await backend.plugins.saveSettings(id, { webhook: 'https://b.example.test', token: 'second' })).toMatchObject({ secrets: { token: true, pin: false } })
    expect(await context(id)).toMatchObject({ settings: { webhook: 'https://b.example.test' }, secrets: { token: 'second' } })
    // Back to the default is a change too.
    expect(await backend.plugins.saveSettings(id, { webhook: null })).toMatchObject({ secrets: { token: false, pin: false } })
    expect(backend.credentials.get('plugin-settings', id)).toBeNull()
  })

  it('asks for a setting only while the one it names is empty', async () => {
    const { id, settingsMissing } = await install('1.0.0', [{ ...fields[0], required: false, bindsCredential: true }, { ...fields[1], requiredUnless: 'webhook' }])
    expect(settingsMissing).toBe(true)
    await expect(backend.plugins.saveSettings(id, { webhook: '' })).rejects.toThrow('密钥 为必填项')
    await backend.plugins.saveSettings(id, { webhook: 'https://a.example.test' })
    expect(backend.plugins.list()[0]).not.toHaveProperty('settingsMissing')
    // Without the address the key it cleared is needed again.
    await backend.plugins.saveSettings(id, { token: 'first' })
    await expect(backend.plugins.saveSettings(id, { webhook: null })).rejects.toThrow('密钥 为必填项')
    await backend.plugins.saveSettings(id, { webhook: null, token: 'second' })
    expect(await context(id)).toMatchObject({ secrets: { token: 'second' } })
  })

  it('refuses a changed bound setting that leaves a required secret empty, and changes nothing', async () => {
    const { id } = await install('1.0.0', [{ ...fields[0], bindsCredential: true }, fields[1]])
    await backend.plugins.saveSettings(id, { webhook: 'https://a.example.test', token: 'first' })
    await expect(backend.plugins.saveSettings(id, { webhook: 'https://b.example.test' })).rejects.toThrow('密钥 为必填项')
    expect(await context(id)).toMatchObject({ settings: { webhook: 'https://a.example.test' }, secrets: { token: 'first' } })
  })

  it('never holds a secret with the other address while one is being changed', async () => {
    const values = new Map<string, { payload: Record<string, string> }>()
    const seen: unknown[] = []
    const bound = [PluginSettingField.parse({ ...fields[0], bindsCredential: true }), PluginSettingField.parse(fields[1])]
    const look = () => seen.push([store.values('demo', bound).webhook, store.secrets('demo').token])
    const store: PluginSettingsStore = new PluginSettingsStore(path.join(root, 'bound.json'), {
      get: (_kind, id) => { const found = values.get(id); return found ? { kind: 'plugin-settings', account: null, updatedAt: 0, ...found } : null },
      set: async (_kind, id, { payload }) => { values.set(id, { payload: { ...payload } }); look() },
      delete: async (_kind, id) => { values.delete(id); look() }
    })
    await store.save('demo', bound, { webhook: 'https://a.example.test', token: 'first' })
    await store.save('demo', bound, { webhook: 'https://b.example.test', token: 'second' })
    expect(seen).toEqual([['https://a.example.test', 'first'], ['https://a.example.test', undefined], ['https://b.example.test', 'second']])
  })

  it('survives disable and enable, drops what a new version no longer declares, and goes on uninstall', async () => {
    const { id } = await install()
    await backend.plugins.saveSettings(id, { webhook: 'https://hooks.example.test/1', token: 's3cret', channel: 'ops' })
    await backend.plugins.setEnabled(id, false)
    await backend.plugins.setEnabled(id, true)
    expect(backend.plugins.settings(id)).toMatchObject({ values: { webhook: 'https://hooks.example.test/1', channel: 'ops' }, secrets: { token: true } })
    // 1.1.0 drops the channel and the secret, and makes loud plain text.
    await install('1.1.0', [fields[0], { key: 'loud', type: 'text', label: '提醒', required: false }])
    expect(backend.plugins.settings(id)).toEqual({ fields: expect.any(Array), values: { webhook: 'https://hooks.example.test/1' }, secrets: {} })
    expect(backend.credentials.get('plugin-settings', id)).toBeNull()
    await backend.plugins.saveSettings(id, { loud: 'always' })
    await backend.plugins.uninstall(id)
    expect(JSON.parse(await readFile(path.join(root, 'plugin-settings.json'), 'utf8'))).toEqual({ version: 1, plugins: {} })
    await install('1.1.0', [fields[0], { key: 'loud', type: 'text', label: '提醒', required: false }])
    expect(backend.plugins.settings(id).values).toEqual({})
  })

  it('lets a plugin work only in a folder the user picked as one', async () => {
    await backend.close()
    backend = await open('0.26.0')
    const library = path.join(root, 'library')
    await mkdir(library)
    await writeFile(path.join(root, 'file'), '')
    const text = { key: 'library', type: 'text', label: '内容库', required: true }
    const { id } = await install('1.0.0', [text])
    await backend.plugins.saveSettings(id, { library })
    expect(backend.plugins.folders(id)).toEqual([])
    // What was typed into a plain setting was not picked as a folder to work in.
    expect(await install('1.1.0', [{ ...text, folder: true }], '>=0.26.0')).toMatchObject({ settingsMissing: true })
    expect(backend.plugins.settings(id).values).toEqual({})
    for (const value of ['library', path.join(root, 'file'), path.join(root, 'gone')]) await expect(backend.plugins.saveSettings(id, { library: value })).rejects.toThrow(/^内容库/)
    expect(backend.plugins.folders(id)).toEqual([])
    await backend.plugins.saveSettings(id, { library: library + path.sep })
    expect(backend.plugins.folders(id)).toEqual([library])
    // It stays across an update and a restart, and goes with the plugin.
    await install('1.2.0', [{ ...text, folder: true, hint: '新' }], '>=0.26.0')
    await backend.close()
    backend = await open('0.26.0')
    expect(backend.plugins.folders(id)).toEqual([library])
    await backend.plugins.uninstall(id)
    expect(backend.plugins.folders(id)).toEqual([])
  })

  // As an Antumi before them leaves it: the record without the field, the package with it.
  it.each([['bindsCredential', { bindsCredential: true }], ['requiredUnless', { required: true, requiredUnless: 'loudness' }]])('asks to reinstall a package an older Antumi took without its %s, and keeps what was set', async (name, relation) => {
    const from = path.join(root, 'loose')
    const plain = [{ ...fields[0], required: false }, { key: 'loudness', type: 'text', label: '音量', required: false }]
    await pluginFixture(from, { source: null, pages: [page], extra: { contributes: { settings: plain } } })
    const manifest: PluginManifest = JSON.parse(await readFile(path.join(from, 'manifest.json'), 'utf8'))
    const declared = (antumi: string, version = '1.0.0') => JSON.stringify({ ...manifest, version, engines: { antumi }, contributes: { ...manifest.contributes, settings: [{ ...plain[0], ...relation }, plain[1]] } })
    const { id } = await backend.plugins.install({ kind: 'local', path: from })
    await backend.plugins.saveSettings(id, { webhook: 'https://a.example.test' })
    await writeFile(path.join(root, 'plugins', id, '1.0.0', 'manifest.json'), declared('>=0.15.0 <1.0.0'))
    await backend.close()
    backend = await open()
    expect(backend.plugins.list()[0]).toMatchObject({ problem: expect.stringContaining(name), manifestRecovery: 'reinstall' })
    // The same package is no way out, and says why; a new version that names its floor is.
    await writeFile(path.join(from, 'manifest.json'), declared('>=0.15.0 <1.0.0'))
    await expect(backend.plugins.install({ kind: 'local', path: from })).rejects.toThrow(new RegExp(`${name}.*>=0\\.23\\.4-beta\\.4`))
    await writeFile(path.join(from, 'manifest.json'), declared('>=0.23.4-beta.4 <1.0.0', '1.0.1'))
    expect(await backend.plugins.install({ kind: 'local', path: from })).toMatchObject({ problem: null })
    expect(backend.plugins.list()[0]).not.toHaveProperty('manifestRecovery')
    expect(backend.plugins.settings(id).values).toMatchObject({ webhook: 'https://a.example.test' })
  })

  // A folder an agent's MCP server still holds on Windows; a read-only parent stands in for it here.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('drops settings, secrets and data even when its files cannot go yet, and sweeps the files at the next start', async () => {
    const { id } = await install()
    await backend.plugins.saveSettings(id, { webhook: 'https://hooks.example.test/1', token: 's3cret' })
    await backend.data.set(id, 'k', 'v')
    const folder = path.join(root, 'plugins', id)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await chmod(folder, 0o500)
    try {
      await expect(backend.plugins.uninstall(id, true)).resolves.toBeUndefined()
      expect(backend.plugins.list()).toEqual([])
      expect(backend.credentials.get('plugin-settings', id)).toBeNull()
      expect(JSON.parse(await readFile(path.join(root, 'plugin-settings.json'), 'utf8'))).toEqual({ version: 1, plugins: {} })
      expect(backend.data.hasData(id)).toBe(false)
      await expect(access(path.join(folder, '1.0.0'))).resolves.toBeUndefined()
    } finally { await chmod(folder, 0o700) }
    await backend.close()
    backend = await backendService(root, { sweepAfterMs: 0 }, undefined, '0.23.4-beta.4')
    await vi.waitFor(() => expect(access(folder)).rejects.toThrow())
  })
})
