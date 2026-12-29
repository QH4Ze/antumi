import { expect, it } from 'vitest'
import { shortcutLabel, withShortcut } from '../../../shared/keyboard-shortcuts'
import { setLocale } from '../i18n'
import { SHORTCUT_PLATFORM } from '../keyboard-shortcuts'
import { matchingShortcuts } from './KeyboardShortcutSettings'

it('finds localized actions, editing references and the current replacement binding', () => {
  setLocale('zh-CN')
  const defaults = { version: 1 } as const
  expect(matchingShortcuts(defaults, null, '发送').actions).toContain('send-message')
  expect(matchingShortcuts(defaults, null, '换行').visibleReferences).not.toHaveLength(0)
  const custom = withShortcut(defaults, SHORTCUT_PLATFORM, 'search', {
    key: 'j', shift: false, ctrl: true, meta: false, alt: false
  })
  const keys = shortcutLabel(custom, SHORTCUT_PLATFORM, 'search').toLowerCase()
  expect(matchingShortcuts(custom, null, keys).actions).toContain('search')
  expect(matchingShortcuts(defaults, null, keys).actions).not.toContain('search')
  expect(matchingShortcuts(defaults, { features: [] }, '').actions).not.toContain('toggle-browser')
})
