import { create } from 'zustand'
import en from '../../../../../CHANGELOG.en.md?raw'
import zh from '../../../../../CHANGELOG.md?raw'
import app from '../../../../../package.json'
import { releaseNotesByLanguage } from '../../shared/release-notes'
import { appVersion } from './desktop-bridge'

export const useReleaseNotes = create<{ open: boolean; ready: boolean; release: { version: string; notes: { zh: string; en: string } } }>(() => ({
  open: false, ready: false, release: { version: app.version, notes: releaseNotesByLanguage({ zh, en }, app.version) }
}))

export async function loadCurrentRelease(): Promise<void> {
  const version = await appVersion() ?? app.version
  useReleaseNotes.setState({ ready: true, release: { version, notes: releaseNotesByLanguage({ zh, en }, version) } })
}

export function openReleaseNotes(): void {
  useReleaseNotes.setState({ open: true })
}
