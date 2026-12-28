import { compareVersions, isVersion } from '@antumi/protocol'

export function releaseNotes(changelog: string, version: string): string {
  const sections = changelog.split(/^## /m).slice(1)
  const section = sections.find((entry) => entry.split(/\s/)[0]?.replace(/^v/, '') === version.replace(/^v/, ''))
  return section?.slice(section.indexOf('\n') + 1).trim() ?? ''
}

// Betas and versions from before the English changelog have only the Chinese.
export function releaseNotesByLanguage(changelogs: { zh: string; en: string }, version: string): { zh: string; en: string } {
  const zh = releaseNotes(changelogs.zh, version)
  return { zh, en: releaseNotes(changelogs.en, version) || zh }
}

const BREAKING = /^### (?:破坏性改动|Breaking changes)/m
const entries = (text: string) => text.split('\n').filter((line) => /^- /u.test(line))

// The first five entries, after every breaking change under its own heading: the version number
// does not say there are any.
export function releaseHighlights(notes: string): string {
  const sections = notes.split(/^(?=### )/m)
  const breaking = sections.filter((section) => BREAKING.test(section)).flatMap(entries)
  const rest = sections.filter((section) => !BREAKING.test(section)).flatMap(entries).slice(0, 5)
  return [breaking.length > 0 ? `${BREAKING.exec(notes)?.[0]}\n\n${breaking.join('\n')}` : '', rest.join('\n')].filter(Boolean).join('\n\n---\n\n')
}

export function shouldAnnounceRelease(previous: string | null, current: string, existingInstallation = false): boolean {
  if (!isVersion(current)) return false
  if (previous === null) return existingInstallation
  return isVersion(previous) && compareVersions(current, previous) > 0
}
