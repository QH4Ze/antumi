import { create } from 'zustand'
import app from '../../../../../package.json'
import { releaseNotesByLanguage } from '../../shared/release-notes'
import { appVersion } from './desktop-bridge'

type ReleaseNotesState = {
  open: boolean
  ready: boolean
  notesLoaded: boolean
  release: { version: string; notes: { zh: string; en: string } }
}

let changelogsPromise: Promise<{ zh: string; en: string }> | null = null
const loadChangelogs = () => (changelogsPromise ??= Promise.all([
  import('../../../../../CHANGELOG.md?raw'),
  import('../../../../../CHANGELOG.en.md?raw')
]).then(([zh, en]) => ({ zh: zh.default, en: en.default })))

export const useReleaseNotes = create<ReleaseNotesState>(() => ({
  open: false, ready: false, notesLoaded: false, release: { version: app.version, notes: { zh: '', en: '' } }
}))

export async function loadCurrentRelease(): Promise<void> {
  const version = await appVersion() ?? app.version
  const current = useReleaseNotes.getState()
  if (current.notesLoaded) {
    const changelogs = await loadChangelogs()
    useReleaseNotes.setState({ ready: true, release: { version, notes: releaseNotesByLanguage(changelogs, version) } })
    return
  }
  useReleaseNotes.setState({ ready: true, release: { version, notes: current.release.notes } })
}

export async function loadReleaseNotes(): Promise<void> {
  const version = useReleaseNotes.getState().release.version
  const changelogs = await loadChangelogs()
  useReleaseNotes.setState((state) => ({
    notesLoaded: true,
    release: { version: state.release.version, notes: releaseNotesByLanguage(changelogs, state.release.version || version) }
  }))
}

export function openReleaseNotes(): void {
  useReleaseNotes.setState({ open: true })
  if (!useReleaseNotes.getState().notesLoaded) void loadReleaseNotes()
}
