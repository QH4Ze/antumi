import { createElement, type ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { marketRows } from '../plugin-market-view'
import { PluginMarketDetailDialog } from './PluginMarketDetail'
import { PluginRecommendedDialog } from './PluginRecommendedDialog'
import { renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
})

const reason = 'needs a newer Antumi'
const alert = `<p class="modal-error" role="alert">${reason}</p>`
const nothing = () => {}
const [row] = marketRows([{ id: 'demo.one', name: 'One', description: '说明', descriptionEn: 'About', repository: 'acme/one' }], new Set())
if (!row) throw new Error('no row')
const details = (props: Partial<ComponentProps<typeof PluginMarketDetailDialog>>) => renderToStaticMarkup(createElement(PluginMarketDetailDialog, {
  row, busy: false, working: false, status: null, refusal: reason, onInstall: nothing, onClose: nothing, ...props
}))

describe('why an install was refused', () => {
  it('is said in the details of the entry', () => {
    expect(details({})).toContain(alert)
    expect(details({ refusal: null })).not.toContain('modal-error')
  })

  it('is preceded by the environment variables a listed plugin reads', () => {
    const [pinned] = marketRows([{
      id: 'acme.one', name: 'One', description: '说明', descriptionEn: 'About', author: 'acme', repository: 'acme/one', tag: '1.0.0', version: '1.0.0', asset: 'one-1.0.0.zip',
      sha256: 'a'.repeat(64), code: true, contributes: ['sources'], access: { antumi: [], network: [], files: [], processes: [] }, scanned: { at: '2026-12-30', rules: 21 }, env: ['ACME_TOKEN']
    }], new Set())
    if (!pinned) throw new Error('no row')
    expect(details({ row: pinned })).toContain('ACME_TOKEN')
  })

  it('is said in the recommended list', () => {
    const html = renderToStaticMarkup(createElement(PluginRecommendedDialog, { entries: [], plugins: [], busy: false, refusal: reason, onInstall: nothing, onClose: nothing }))
    expect(html).toContain(alert)
  })
})
