import { describe, expect, it } from 'vitest'
import { chatSettingsSection, guideFor, guideImage, guidePage, guideSettingsSection } from './guide-page'
import { DOCUMENTED_GUIDE_SETTINGS } from './guide-settings-links'

describe('guidePage', () => {
  it("takes the guide's heading for the page's title and leaves the rest as its body", () => {
    expect(guidePage('# Welcome\n\nFirst steps.\n')).toEqual({ title: 'Welcome', body: 'First steps.\n' })
    expect(guidePage('# Welcome\r\n\r\nFirst steps.\r\n')).toEqual({ title: 'Welcome', body: 'First steps.\r\n' })
    expect(guidePage('First steps.\n')).toEqual({ title: '使用指南', body: 'First steps.\n' })
  })

  it('finds a heading in both bundled guides', () => {
    expect(guideFor('zh-CN').title).toBe('Antumi 使用指南')
    expect(guideFor('en').title).toBe('Antumi user guide')
  })

  it('bundles every screenshot the guides show', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      // The guides are text only, as the help skill reads them more than people do; an image added later must be bundled.
      const sources = [...guideFor(locale).body.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1] ?? '')
      for (const src of sources) expect(guideImage(src), src).toBeTruthy()
    }
  })

  it('only allows documented settings destinations from chat replies', () => {
    expect(chatSettingsSection('antumi:settings/accounts')).toBe('accounts')
    expect(chatSettingsSection('antumi:settings/not-a-section')).toBeNull()
    expect(chatSettingsSection('antumi:settings/accounts?next=about')).toBeNull()
    const inDocs = new Set(['zh-CN', 'en'].flatMap((locale) =>
      [...guideFor(locale as 'zh-CN' | 'en').body.matchAll(/\]\((antumi:settings\/[a-z-]+)\)/g)].map((match) => match[1]!)
    ))
    expect([...DOCUMENTED_GUIDE_SETTINGS].sort()).toEqual([...inDocs].sort())
  })

  it('links configuration topics to its place in Settings, and only to sections that exist', () => {
    expect(guideSettingsSection('antumi:settings/model-providers')).toBe('model-providers')
    expect(guideSettingsSection('https://example.com')).toBeNull()
    const known = new Set(['agents', 'about', 'model-providers', 'accounts', 'plugins', 'mobile', 'permissions', 'conversation', 'keyboard-shortcuts', 'backend-location', 'skills', 'session-import', 'usage',
      'appearance', 'general', 'notifications', 'pet', 'run', 'antumi-tools', 'conversation-isolation', 'projects', 'voice', 'read-aloud', 'knowledge', 'browser', 'web-access'])
    for (const locale of ['zh-CN', 'en'] as const) {
      const sections = [...guideFor(locale).body.matchAll(/\]\((antumi:[^)]+)\)/g)].map((match) => guideSettingsSection(match[1] ?? ''))
      expect(sections.length).toBeGreaterThan(0)
      for (const section of sections) expect(known.has(section ?? ''), String(section)).toBe(true)
    }
  })
})
