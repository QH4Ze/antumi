import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PluginManifest } from '@antumi/protocol'
import { AttachmentStore } from './attachment-store'
import { CredentialStore } from './credential-store'
import { pluginFixture } from './plugin-fixtures'
import { readManifest } from './plugin-package'
import { PluginService } from './plugin-service'
import { SourceConfigStore } from './source-config'
import { LoginFlows } from './source-login-flow'
import { SourceService } from './source-service'

const word = { id: 'word', title: 'Word 文档', extensions: ['docx'], entry: 'word/index.html' }

describe('a plugin of file viewers', () => {
  let root: string
  let sources: SourceService
  let plugins: PluginService
  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'antumi-viewers-')))
    const config = new SourceConfigStore(path.join(root, 'sources.json'))
    const credentials = new CredentialStore(path.join(root, 'credentials.json'))
    await Promise.all([config.load(), credentials.load()])
    sources = new SourceService([], config, credentials, new LoginFlows(), {
      importedKeys: () => new Set(), importTask: () => { throw new Error('unused') }, get: () => { throw new Error('unused') }, setSnapshot: () => { throw new Error('unused') }
    }, { dismissedIssues: () => new Set(), dismissIssue: () => {}, restoreIssue: () => {} }, new AttachmentStore(root), { inboxChanged: () => {}, listChanged: () => {} })
    plugins = new PluginService(path.join(root, 'plugins'), '0.15.11', sources, config, [])
    await plugins.load()
  })
  afterEach(async () => { sources.stop(); await plugins.close(); await rm(root, { recursive: true, force: true }) })

  const write = async (fileViewers: unknown[] = [word]) => {
    const from = path.join(root, 'input')
    await mkdir(path.join(from, 'word/lib'), { recursive: true })
    await writeFile(path.join(from, 'word/index.html'), '<script src="lib/a.js"></script>')
    await writeFile(path.join(from, 'word/lib/a.js'), 'go()')
    await writeFile(path.join(from, 'manifest.json'), JSON.stringify(PluginManifest.parse({ id: 'demo.office', version: '1.0.0', engines: { antumi: '>=0.15.0 <1.0.0' }, contributes: { fileViewers } })))
    return from
  }

  it('installs without a backend and serves each viewer its directory, marked as a viewer', async () => {
    const from = await write()
    expect(await plugins.inspect({ kind: 'local', path: from })).toMatchObject({ code: true, fileViewers: [word] })
    expect(await plugins.install({ kind: 'local', path: from })).toMatchObject({ enabled: true, problem: null, code: true, fileViewers: [word] })
    const files = await plugins.pageFiles('demo.office', 'word')
    expect(files).toMatchObject({ entry: 'index.html', viewer: true })
    expect(files.files.map((file) => file.path).sort()).toEqual(['index.html', 'lib/a.js'])
    await expect(plugins.pageCall('demo.office', 'word', 'echo', null)).rejects.toThrow('未声明')
    await expect(plugins.pageFiles('demo.office', 'excel')).rejects.toThrow('未声明')
    await plugins.setEnabled('demo.office', false)
    await expect(plugins.pageFiles('demo.office', 'word')).rejects.toThrow('停用')
  })

  it('leaves a page of the same package a page', async () => {
    const from = await write()
    await pluginFixture(from, { source: null, pages: [{ id: 'demo', label: 'Demo', entry: 'page/index.html' }], extra: { contributes: { fileViewers: [word] } } })
    await plugins.install({ kind: 'local', path: from })
    expect(await plugins.pageFiles('demo.source', 'demo')).not.toHaveProperty('viewer')
    expect(await plugins.pageFiles('demo.source', 'word')).toMatchObject({ viewer: true })
    await expect(plugins.pageCall('demo.source', 'demo', 'echo', 1)).resolves.toEqual({ result: 1 })
    await expect(plugins.pageCall('demo.source', 'word', 'echo', 1)).rejects.toThrow('未声明')
  })

  it('holds a viewer\'s entry to a page\'s rules', async () => {
    await expect(readManifest(await write([{ ...word, entry: 'word/missing.html' }]), '0.16.0')).rejects.toThrow('找不到')
    await expect(readManifest(await write([{ ...word, entry: 'index.html' }]), '0.16.0')).rejects.toThrow('子目录')
    await expect(readManifest(await write([{ ...word, entry: '../word/index.html' }]), '0.16.0')).rejects.toThrow()
  })
})
