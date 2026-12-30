import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from './i18n'
import { foundSections, matches, matchesOwnOnly, searchPanel, sectionPanels, type SearchablePanel, type SectionParts } from './settings-search'

afterEach(() => setLocale('zh-CN'))

// The task sources page: generic words on the page, each source a row of its own.
const page: SearchablePanel & SectionParts<SearchablePanel> = {
  id: 'sources',
  title: '任务来源',
  keywords: ['token', 'issue'],
  rows: [
    { id: 'source-github', title: 'GitHub', keywords: ['github'] },
    { id: 'source-jira', title: 'Jira', keywords: ['jira', 'Site URL'] }
  ]
}

describe('settings search', () => {
  it('lists the page, then its rows', () => {
    expect(sectionPanels(page).map((panel) => panel.id)).toEqual(['sources', 'source-github', 'source-jira'])
  })

  it('lands on the row a source name or one of its labels finds', () => {
    expect(searchPanel(page, 'jira')?.id).toBe('source-jira')
    expect(searchPanel(page, 'github')?.id).toBe('source-github')
    expect(searchPanel(page, 'site url')?.id).toBe('source-jira')
  })

  it('lands on the page, no row open, for its title or a word every source shares', () => {
    expect(searchPanel(page, '任务来源')?.id).toBe('sources')
    expect(searchPanel(page, 'token')?.id).toBe('sources')
    expect(searchPanel(page, 'linear')).toBeUndefined()
    expect(searchPanel(page, '')).toBeUndefined()
  })

  it('keeps tabs and an action ahead of rows', () => {
    const tabbed = { id: 'a', title: 'A', tabs: [{ id: 'a1', title: 'A1' }], action: { id: 'a2', title: 'A2' }, rows: [{ id: 'a3', title: 'A3' }] }
    expect(sectionPanels(tabbed).map((panel) => panel.id)).toEqual(['a1', 'a2', 'a3'])
  })
})

it('finds this computer\'s rows by their own words, and says when nothing else was found', () => {
  const mixed = { id: 'browser', title: 'Browser', keywords: ['chromium'], own: ['side panel'] }
  expect(matches(mixed, 'panel')).toBe(true)
  expect(matchesOwnOnly(mixed, 'panel')).toBe(true)
  expect(matchesOwnOnly(mixed, 'chromium')).toBe(false)
  expect(matchesOwnOnly({ ...mixed, tabs: [{ id: 'other', title: 'Panels' }] }, 'panel')).toBe(false)
})

it('opens a page found only by its contents when no other was found', () => {
  const found = (named: string[]) => foundSections(['shortcuts', 'agents', 'chats'], (id) => named.includes(id), (id) => id === 'shortcuts')
  expect(found(['agents'])).toEqual({ visible: ['shortcuts', 'agents'], openable: ['agents'] })
  expect(found([])).toEqual({ visible: ['shortcuts'], openable: ['shortcuts'] })
  expect(found(['shortcuts', 'chats']).openable).toEqual(['shortcuts', 'chats'])
})
