import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { setLanguage } from '../i18n'
import { askAuthorAvatar } from '../plugin-author-avatar'
import { marketRows } from '../plugin-market-view'
import { renderToStaticMarkup, testCore } from '../test-host'
import { fakeCore } from '../test-two-hosts'
import { PluginMarketCard } from './PluginMarketCard'
import { PluginMarketDetailDialog } from './PluginMarketDetail'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
})
// A server render reads a store's first state; these read the live one.
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const IMAGE = 'data:image/png;base64,iVBORw0KGgo='
const nothing = () => {}
const [row] = marketRows([{ id: 'demo.one', name: 'One', description: '说明', descriptionEn: 'About', repository: 'acme/one' }], new Set())
if (!row) throw new Error('no row')
const card = () => renderToStaticMarkup(createElement(PluginMarketCard, { row, busy: false, working: false, onOpen: nothing, onInstall: nothing, onUpdate: nothing }))
const details = () => renderToStaticMarkup(createElement(PluginMarketDetailDialog, { row, busy: false, working: false, status: null, refusal: null, onInstall: nothing, onClose: nothing }))
const letter = '<span class="market-author-avatar" aria-hidden="true">A</span>'
const picture = `<span class="market-author-avatar" aria-hidden="true" data-image=""><img src="${IMAGE}" alt="" draggable="false"/></span>`

beforeEach(() => testCore.setState(testCore.getInitialState(), true))

describe('the picture before a market author\'s name', () => {
  it('is their initial until there is one, in the card and the details', () => {
    expect(card()).toContain(`${letter}<span class="market-card-author-name">acme</span>`)
    expect(details()).toContain(`${letter}acme`)
  })

  it('is asked for once per author, and drawn wherever they are named', async () => {
    const core = fakeCore({ 'plugins.authorAvatar': () => ({ image: IMAGE }) }, ['plugin-author-avatars'])
    testCore.setState({ rpc: core.rpc })
    await Promise.all([askAuthorAvatar(core.rpc, 'acme').answer, askAuthorAvatar(core.rpc, 'acme').answer])
    expect(core.params('plugins.authorAvatar')).toEqual([{ author: 'acme' }])
    expect(card()).toContain(`${picture}<span class="market-card-author-name">acme</span>`)
    expect(details()).toContain(`${picture}acme`)
  })

  it('stays the initial when core refuses, and is asked for again the next time', async () => {
    const core = fakeCore({ 'plugins.authorAvatar': () => new Error('offline') }, ['plugin-author-avatars'])
    testCore.setState({ rpc: core.rpc })
    expect(await askAuthorAvatar(core.rpc, 'acme').answer).toBeNull()
    expect(card()).toContain(letter)
    await askAuthorAvatar(core.rpc, 'acme').answer
    expect(core.params('plugins.authorAvatar')).toHaveLength(2)
  })

  it.each([['zh-CN', '作者 '], ['en', 'By '], ['pt-BR', 'Por ']] as const)('keeps the words around the name in %s', async (language, before) => {
    await setLanguage(language)
    try { expect(details()).toContain(`${before}${letter}acme ·`) } finally { await setLanguage('zh-CN') }
  })
})
