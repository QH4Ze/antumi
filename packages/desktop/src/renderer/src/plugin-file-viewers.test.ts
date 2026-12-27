import { describe, expect, it } from 'vitest'
import { PluginInfo, PluginMarketEntry } from '@antumi/protocol'
import { chosenFileViewer, fileExtension, fileViewersFor, marketFileViewer } from './plugin-file-viewers'
import { pluginName } from './plugin-name'
import { findFramedSurface } from './plugin-pages'

const plugin = (id: string, extensions: string[], extra: Record<string, unknown> = {}) => PluginInfo.parse({
  id, version: '1.0.0', enabled: true, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' }, problem: null, name: id,
  fileViewers: [{ id: 'main', title: '文档', translations: { en: { title: 'Document' } }, extensions, entry: 'main/index.html' }], ...extra
})
const listed = (id: string, fileExtensions?: string[]) => PluginMarketEntry.parse({
  id, name: id, description: '预览', descriptionEn: 'Preview', author: 'demo', repository: 'demo/plugins', tag: 'v1.0.0', version: '1.0.0', asset: 'a-1.0.0.zip',
  sha256: '0'.repeat(64), code: true, contributes: ['fileViewers'], access: {}, scanned: { at: '2026-12-23', rules: 14 }, ...(fileExtensions ? { fileExtensions } : {})
})

describe('the viewer of a file', () => {
  it('goes by its extension, whatever its case and folders', () => {
    expect(['/a.b/Report.DOCX', 'C:\\docs\\x.tar.gz', '/a.b/README', '/work/.docx'].map(fileExtension)).toEqual(['docx', 'gz', '', 'docx'])
  })

  it('is the first enabled plugin\'s that claims it, until the user switches', () => {
    const plugins = [plugin('a.off', ['docx'], { enabled: false }), plugin('a.sheet', ['xlsx']), plugin('a.one', ['docx']), plugin('a.two', ['doc', 'docx'])]
    const viewers = fileViewersFor(plugins, '/work/a.docx', 'en')
    expect(viewers.map((viewer) => viewer.label)).toEqual(['Document · a.one', 'Document · a.two'])
    expect(chosenFileViewer(viewers, undefined)?.plugin).toBe('a.one')
    expect(chosenFileViewer(viewers, { plugin: 'a.two', viewer: 'main' })?.plugin).toBe('a.two')
    expect(chosenFileViewer(viewers, { plugin: 'a.gone', viewer: 'main' })?.plugin).toBe('a.one')
    expect(chosenFileViewer(fileViewersFor(null, '/work/a.docx', 'en'), undefined)).toBeNull()
  })

  it('is framed by its id as a page is, and names a plugin with nothing else to be called by', () => {
    const one = plugin('a.one', ['docx'], { name: undefined })
    expect(findFramedSurface([one], { plugin: 'a.one', page: 'main' }, 'en')).toEqual({ version: '1.0.0', label: 'Document' })
    expect(findFramedSurface([{ ...one, enabled: false }], { plugin: 'a.one', page: 'main' }, 'en')).toBeNull()
    expect(pluginName(one)).toBe('文档')
  })

  it('is offered from the market when it is not installed', () => {
    const entries = [listed('demo.plain'), listed('demo.office', ['docx', 'xlsx'])]
    expect(marketFileViewer(entries, [], '/work/a.XLSX')?.id).toBe('demo.office')
    expect(marketFileViewer(entries, [], '/work/a.zip')).toBeNull()
    const windows = entries.map((entry) => ({ ...entry, platforms: ['windows' as const] }))
    expect(marketFileViewer(windows, [], '/work/a.docx', 'macos')).toBeNull()
    expect(marketFileViewer(windows, [], '/work/a.docx', 'windows')?.id).toBe('demo.office')
    expect(marketFileViewer(entries, [plugin('demo.office', ['docx'], { enabled: false })], '/work/a.docx')).toBeNull()
  })
})
