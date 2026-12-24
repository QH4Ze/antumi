import { describe, expect, it } from 'vitest'
import { mobileMayCall } from './mobile-access'
import { PluginInfo, PluginManifest } from './plugin'
import { pluginAccessAdded, pluginHasCode } from './plugin-access'
import { PluginIndexEntry } from './plugin-market'
import { readPluginPageFiles } from './plugin-page-files'
import { CORE_FEATURES } from './rpc'

const word = { id: 'word', title: 'Word 文档', translations: { en: { title: 'Word document' } }, extensions: ['docx'], entry: 'word/index.html' }
const manifest = (contributes: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id: 'demo.office', version: '1.0.0', engines: { antumi: '>=0.1.0' }, contributes, ...extra })
const entry = { runtime: 'node', main: 'main.mjs' }
const valid = (contributes: Record<string, unknown>, extra?: Record<string, unknown>) => PluginManifest.safeParse(manifest(contributes, extra)).success

describe('file viewers', () => {
  it('stand alone, without a backend, beside whatever else needs one', () => {
    expect(PluginManifest.parse(manifest({ fileViewers: [word] }))).toMatchObject({ contributes: { fileViewers: [word] } })
    expect(valid({ fileViewers: [word], settings: [{ key: 'zoom', type: 'text', label: 'Zoom', required: false }] })).toBe(false)
    expect(valid({ fileViewers: [word], settings: [{ key: 'zoom', type: 'text', label: 'Zoom', required: false }] }, { entry })).toBe(true)
    expect(valid({ fileViewers: [] })).toBe(false)
  })

  it('share one namespace of ids with pages and views', () => {
    expect(valid({ fileViewers: [word, { ...word, entry: 'other/index.html' }] })).toBe(false)
    expect(valid({ fileViewers: [word], pages: [{ id: 'word', label: 'Word', entry: 'page/index.html' }] }, { entry })).toBe(false)
    expect(valid({ fileViewers: [word], views: [{ id: 'word', slot: 'overview', title: 'Word', render: 'declarative' }] }, { entry })).toBe(false)
  })

  it('name lowercase extensions, each once', () => {
    for (const extensions of [[], ['.docx'], ['DOCX'], ['docx', 'docx'], ['tar.gz'], ['a'.repeat(17)], Array.from({ length: 33 }, (_, index) => `x${index}`)]) {
      expect(valid({ fileViewers: [{ ...word, extensions }] }), JSON.stringify(extensions)).toBe(false)
    }
    expect(valid({ fileViewers: [{ ...word, extensions: ['docx', 'c++', '7z'] }] })).toBe(true)
  })

  it('are code, so a package that gains one asks the user again', () => {
    const data = { id: 'demo.office', contributes: { mcpServers: [] } }
    const viewing = { id: 'demo.office', contributes: { fileViewers: [word] } }
    expect(pluginHasCode(data)).toBe(false)
    expect(pluginHasCode(viewing)).toBe(true)
    expect(pluginAccessAdded(data, viewing)).toMatchObject({ code: true })
    expect(pluginAccessAdded({ ...data, entry }, viewing)).toBeNull()
  })

  it('leave one a client cannot read out of a listing', () => {
    const info = PluginInfo.parse({
      id: 'demo.office', version: '1.0.0', enabled: true, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' }, problem: null,
      fileViewers: [word, { ...word, id: 'later', extensions: ['a much longer kind of extension'] }]
    })
    expect(info.fileViewers).toEqual([word])
  })

  it('are listed by the market by extension, a bad list costing only itself', () => {
    const listed = {
      id: 'demo.office', name: 'Office', description: '预览', descriptionEn: 'Preview', author: 'demo', repository: 'demo/plugins', tag: 'v1.0.0', version: '1.0.0',
      asset: 'office-1.0.0.zip', sha256: '0'.repeat(64), code: true, contributes: ['fileViewers'], access: {}, scanned: { at: '2026-12-23', rules: 14 }
    }
    expect(PluginIndexEntry.parse({ ...listed, fileExtensions: ['docx', 'xlsx'] }).fileExtensions).toEqual(['docx', 'xlsx'])
    expect(PluginIndexEntry.parse(listed).fileExtensions).toBeUndefined()
    expect(PluginIndexEntry.parse({ ...listed, fileExtensions: ['.docx'] })).toMatchObject({ id: 'demo.office', fileExtensions: undefined })
  })

  it('are served under a policy naming no address but their own', () => {
    const files = [{ path: 'index.html', base64: '' }]
    const viewer = readPluginPageFiles({ version: '1.0.0', entry: 'index.html', viewer: true, files }, (base64) => Buffer.from(base64, 'base64'))
    expect(viewer.policy('antumi-plugin:').split('; ')).toEqual([
      "default-src 'none'", 'script-src antumi-plugin:', "style-src antumi-plugin: 'unsafe-inline'", 'img-src antumi-plugin: data: blob:', 'font-src antumi-plugin: data: blob:',
      'media-src antumi-plugin: data: blob:', 'worker-src blob:', "connect-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"
    ])
    const page = readPluginPageFiles({ version: '1.0.0', entry: 'index.html', files }, (base64) => Buffer.from(base64, 'base64'))
    expect(page.policy('antumi-plugin:')).toContain('https:')
  })

  it('stay on the computer', () => {
    expect(CORE_FEATURES).toEqual(expect.arrayContaining(['plugin-file-viewers', 'file-bytes']))
    expect(mobileMayCall('files.readBytes', 'operate')).toBe(false)
  })
})
