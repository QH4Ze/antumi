import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { setLanguage } from '../i18n'
import { CommunityDialog } from './CommunityDialog'
import { SupportSettings } from './SupportSettings'
import { inTestHost } from '../test-host'

afterEach(() => setLanguage('zh-CN'))

const DISCORD = 'href="https://discord.gg/jch2nrv48n"'
const dialog = () => renderToStaticMarkup(createElement(CommunityDialog, { onClose: () => {} }))
const page = () => renderToStaticMarkup(inTestHost(createElement(SupportSettings)))

it.each(['en', 'pt-BR'] as const)('offers Discord in %s, with WeChat still there', async (language) => {
  await setLanguage(language)
  expect(dialog()).toContain(DISCORD)
  expect(dialog()).toContain('feedback-community-qr')
  expect(page()).toContain(DISCORD)
  expect(page()).toContain('WeChat')
})

it('keeps to WeChat in a Chinese interface', async () => {
  await setLanguage('zh-CN')
  expect(dialog()).not.toContain('discord.gg')
  expect(page()).not.toContain('discord.gg')
  expect(page()).toContain('support-qr')
})
