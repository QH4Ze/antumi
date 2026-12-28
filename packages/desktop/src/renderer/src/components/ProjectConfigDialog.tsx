import { localized, t, tr } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { tidyProjectConfig, type ProjectConfig } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { useCodingRulesSupported, useCore, usePerform, useHostKey, type Perform } from '../core-store'
import { openHostSettings } from '../front-host'
import { useGitShortfall } from '../git-requirement'
import { CloseIcon, SparkIcon } from './icons'
import { NamedTitle } from './HostPicker'

// Commands stay as written; only the separator follows the interface language.
const SETUP_EXAMPLES = ['pnpm install', 'go mod download', 'uv sync']
const CHECK_EXAMPLES = ['pnpm test', 'go test ./...', 'mvn -q test']
const commandExamples = (commands: string[]): string => `${commands.join(t('labels.listSeparator'))}…`

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; file: string | null; config: ProjectConfig }
  // The file is there but cannot be read; saving writes over it.
  | { state: 'broken'; message: string }

// The fields as the user edits them: the files to copy one a line.
export type Draft = { copy: string; setup: string; check: string }

const draftOf = (config: ProjectConfig): Draft => ({ copy: (config.copy ?? []).join('\n'), setup: config.setup ?? '', check: config.check ?? '' })

// What a config holds, in a few words, for the project's row.
export function projectConfigSummary(config: ProjectConfig): string | null {
  const parts = [config.copy?.length ? t('ProjectConfigDialog.copyFiles', { value1: config.copy.length }) : null, config.setup ? 'setup' : null, config.check ? 'check' : null].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

const FIELD_NAMES: Record<keyof Draft, string> = localized(() => ({ copy: t('ProjectConfigDialog.filesToCopy'), setup: 'setup', check: 'check' }))

// Fills the fields left empty from a suggestion, the user's own words kept; and says what it did.
export function fillFromSuggestion(draft: Draft, suggestion: { config: ProjectConfig; from: string[] }): { draft: Draft; note: string } {
  const suggested = draftOf(suggestion.config)
  const filled = (Object.keys(FIELD_NAMES) as (keyof Draft)[]).filter((name) => !draft[name].trim() && suggested[name])
  const next = { ...draft, ...Object.fromEntries(filled.map((name) => [name, suggested[name]])) }
  if (suggestion.from.length === 0 && filled.length === 0) return { draft, note: t('ProjectConfigDialog.projectTypeNotRecognizedUseTheExamplesIn') }
  if (filled.length === 0) return { draft, note: t('ProjectConfigDialog.allFieldsAlreadyHaveValuesNothingChangedClear') }
  const fields = filled.map((name) => FIELD_NAMES[name]).join(t('labels.listSeparator'))
  const note = suggestion.from.length > 0
    ? t('ProjectConfigDialog.filledBasedOnReviewTheCommandsBeforeSaving', { sources: suggestion.from.join(t('labels.listSeparator')), value2: fields })
    : t('ProjectConfigDialog.filledReviewTheCommandsBeforeSaving', { value2: fields })
  return { draft: next, note }
}

export function configOf(draft: Draft, base?: ProjectConfig): ProjectConfig {
  return tidyProjectConfig({ ...base, copy: draft.copy.split('\n'), setup: draft.setup, check: draft.check })
}

// Saves the config: what the file now holds, null once nothing was left and it went. Wrapped, since
// a failed perform answers null too.
export function saveProjectConfig(perform: Perform, path: string, config: ProjectConfig, onError: (message: string) => void): Promise<{ config: ProjectConfig | null } | null> {
  return perform(async (connection) => ({ config: (await connection.call('projects.writeConfig', { path, config }))?.config ?? null }), onError)
}

// A project's .antumi/project.json as a form: what a new worktree copies from the project, the
// command that readies it, and the one a task's work must pass before review. Saving writes the
// file in the project, where it is meant to be committed.
export function ProjectConfigDialog({ projectPath, onClose, onSaved }: { projectPath: string; onClose: () => void; onSaved?: (config: ProjectConfig | null) => void }) {
  const host = useHostKey()
  const perform = usePerform()
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const rpc = useCore((s) => s.rpc)
  const codingRules = useCodingRulesSupported()
  // Core writes the config at the top of a git repo and refuses elsewhere: said here, before the form is filled in.
  const git = useGitShortfall([projectPath]).shortfall
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [draft, setDraft] = useState<Draft>({ copy: '', setup: '', check: '' })
  const [saving, setSaving] = useState(false)
  // Shown in the dialog: a toast would be under it.
  const [error, setError] = useState<string | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close() }, [])
  useEffect(() => {
    if (!rpc) return
    let current = true
    rpc.call('projects.config', { path: projectPath }).then(
      (info) => {
        if (!current) return
        setLoaded({ state: 'ready', file: info ? `${info.path}/.antumi/project.json` : null, config: info?.config ?? {} })
        setDraft(draftOf(info?.config ?? {}))
      },
      (error: unknown) => {
        if (current) setLoaded({ state: 'broken', message: error instanceof Error ? error.message : String(error) })
      }
    )
    return () => { current = false }
  }, [rpc, projectPath])

  const locked = loaded.state === 'loading' || git !== null
  const save = async () => {
    if (saving || locked) return
    setSaving(true)
    setError(null)
    try {
      const config = configOf(draft, loaded.state === 'ready' ? loaded.config : undefined)
      const saved = await saveProjectConfig(perform, projectPath, config, setError)
      if (!saved) return
      onSaved?.(saved.config)
      onClose()
    } finally {
      setSaving(false)
    }
  }
  const suggest = async () => {
    if (suggesting) return
    setSuggesting(true)
    try {
      const suggestion = await perform((connection) => connection.call('projects.suggestConfig', { path: projectPath }))
      if (!suggestion) return
      const result = fillFromSuggestion(draft, suggestion)
      setDraft(result.draft)
      setNote(result.note)
    } finally {
      setSuggesting(false)
    }
  }
  const field = (name: keyof Draft) => ({
    value: draft[name],
    onChange: (event: { target: { value: string } }) => setDraft((current) => ({ ...current, [name]: event.target.value }))
  })

  return <dialog ref={dialog} className="modal project-config-dialog" aria-labelledby="project-config-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
    <form className="modal-body" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <header className="modal-header"><NamedTitle id="project-config-title">{t('ProjectConfigDialog.projectConfiguration')}</NamedTitle><button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button></header>
      <div className="project-config-source">
        <p className="project-trust-path">{loaded.state === 'ready' && loaded.file ? loaded.file : `${projectPath}/.antumi/project.json`}</p>
        <button type="button" className="button" disabled={locked || suggesting} onClick={() => void suggest()}>
          <SparkIcon />{suggesting ? t('ProjectConfigDialog.inspectingProject') : t('ProjectConfigDialog.suggestFromProject')}
        </button>
      </div>
      {git && <p className="modal-error" role="alert">{t(git === 'git-missing' ? 'gitRequirement.gitNotFound' : 'ProjectConfigDialog.needsGitRepository')}</p>}
      {note && <p className="project-config-note" role="status">{note}</p>}
      {loaded.state === 'broken' && <p className="modal-error">{tr('ProjectConfigDialog.cannotReadExistingFileSavingOverwritesItWith', { value1: loaded.message })}</p>}
      <label className="modal-field">
        <span className="modal-label">{tr('ProjectConfigDialog.filesToCopyIntoANewWorktree', { value1: <span className="modal-optional">{t('ProjectConfigDialog.onePerLineRelativeToProjectRootE')}</span> })}</span>
        <textarea className="input modal-textarea mono project-config-copy" rows={2} spellCheck={false} placeholder=".env" disabled={locked} {...field('copy')} />
      </label>
      <label className="modal-field">
        <span className="modal-label">{tr('ProjectConfigDialog.setupRunOnceAfterCreatingAWorktree', { value1: <span className="modal-optional">{t('ProjectConfigDialog.forExampleInstallDependencies')}</span> })}</span>
        <textarea className="input modal-textarea mono" rows={2} spellCheck={false} placeholder={commandExamples(SETUP_EXAMPLES)} disabled={locked} {...field('setup')} />
      </label>
      <label className="modal-field">
        <span className="modal-label">{tr('ProjectConfigDialog.checkRunBeforeSubmittingATaskForReview', { value1: <span className="modal-optional">{t('ProjectConfigDialog.onFailureKeepRunningAndSendOutputTo')}</span> })}</span>
        <textarea className="input modal-textarea mono" rows={2} spellCheck={false} placeholder={commandExamples(CHECK_EXAMPLES)} disabled={locked} {...field('check')} />
      </label>
      <p className="project-trust-note">{t('ProjectConfigDialog.commandsRunInYourLoginShellAtThe')}</p>
      {codingRules && (
        <button type="button" className="link-button" disabled={saving} onClick={() => { onClose(); openHostSettings(host, 'coding-rules', { host, path: projectPath }) }}>
          {t('CodingRules.title')}
        </button>
      )}
      {error && <p className="modal-error" role="alert">{error}</p>}
      <footer className="modal-footer"><button type="button" className="button ghost" onClick={onClose}>{t('ChatCommandSettings.cancel')}</button><button type="submit" className="button primary" disabled={locked || saving}>{saving ? t('McpSettingsSection.saving') : t('FileEditor.save')}</button></footer>
    </form>
  </dialog>
}
