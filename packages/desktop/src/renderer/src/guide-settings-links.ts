// Settings destinations referenced by docs/GETTING-STARTED*.md; kept apart from guide-page.ts so
// ChatMarkdown never bundles the full raw guide markdown at startup. Tested against the docs.
export const DOCUMENTED_GUIDE_SETTINGS: ReadonlySet<string> = new Set([
  'antumi:settings/about',
  'antumi:settings/accounts',
  'antumi:settings/agents',
  'antumi:settings/antumi-tools',
  'antumi:settings/appearance',
  'antumi:settings/backend-location',
  'antumi:settings/browser',
  'antumi:settings/conversation',
  'antumi:settings/conversation-isolation',
  'antumi:settings/general',
  'antumi:settings/keyboard-shortcuts',
  'antumi:settings/knowledge',
  'antumi:settings/mobile',
  'antumi:settings/model-providers',
  'antumi:settings/notifications',
  'antumi:settings/permissions',
  'antumi:settings/pet',
  'antumi:settings/plugins',
  'antumi:settings/projects',
  'antumi:settings/read-aloud',
  'antumi:settings/run',
  'antumi:settings/skills',
  'antumi:settings/usage',
  'antumi:settings/voice',
  'antumi:settings/web-access'
])

// `antumi:settings/<section>`: a place in Settings the guide names, opened by a click in the app.
// GitHub drops a link of an unknown scheme and shows its text, so the guide still reads there.
export function guideSettingsSection(href: string): string | null {
  return /^antumi:settings\/([a-z-]+)$/.exec(href)?.[1] ?? null
}

export function chatSettingsSection(href: string): string | null {
  return DOCUMENTED_GUIDE_SETTINGS.has(href) ? guideSettingsSection(href) : null
}
