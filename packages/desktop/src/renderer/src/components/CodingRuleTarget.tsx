import { useId, useState } from 'react'
import type { CodingRuleScope } from '@antumi/protocol'
import { useHostKey } from '../core-store'
import { t } from '../i18n'
import { ChatPicker } from './ChatPicker'
import { projectName } from './ProjectPicker'
import { Segmented } from './SettingsControls'

const CUSTOM_PROJECT = '__custom__'

export function useRuleTarget(projects: readonly string[], draft?: { scope: CodingRuleScope; projectPath: string | null }) {
  const [scope, setScope] = useState<CodingRuleScope>(draft?.scope ?? 'global')
  const [path, setPath] = useState(draft?.projectPath ?? projects[0] ?? '')
  const [custom, setCustom] = useState(() => draft
    ? draft.scope === 'project' && draft.projectPath !== null && !projects.includes(draft.projectPath)
    : projects.length === 0)

  const selectScope = (next: CodingRuleScope) => {
    setScope(next)
    if (next === 'project' && !path && projects[0]) {
      setPath(projects[0])
      setCustom(false)
    }
  }
  const selectProject = (value: string) => {
    setCustom(value === CUSTOM_PROJECT)
    if (value !== CUSTOM_PROJECT) setPath(value)
  }

  // Switching to global hides the path without discarding the user's draft.
  const projectPath = scope === 'project' ? path.trim() || null : null
  return { scope, projectPath, projects, path, custom, selectScope, selectProject, setPath }
}

type RuleTarget = ReturnType<typeof useRuleTarget>

export function RuleScopeField({ target, label }: { target: RuleTarget; label: string }) {
  const id = useId()
  return (
    <div className="coding-rules-field">
      <span id={id} className="coding-rules-field-label">{label}</span>
      <Segmented
        labelId={id}
        value={target.scope}
        options={[
          { value: 'global' as const, label: t('CodingRules.scopeGlobal') },
          { value: 'project' as const, label: t('CodingRules.scopeProject') }
        ]}
        onChange={target.selectScope}
      />
    </div>
  )
}

export function RuleProjectField({ target, hint }: { target: RuleTarget; hint?: boolean }) {
  const host = useHostKey()
  if (target.scope !== 'project') return null
  const label = t('CodingRules.fieldProject')
  return (
    <div className="coding-rules-field">
      <span className="coding-rules-field-label">{label}</span>
      {target.projects.length > 0 && (
        <ChatPicker
          label={label}
          value={target.custom ? CUSTOM_PROJECT : target.path}
          placeholder=""
          size="field"
          placement="below"
          options={[...target.projects.map((folder) => ({ value: folder, label: `${projectName(host, folder)} — ${folder}` })), { value: CUSTOM_PROJECT, label: t('CodingRules.fieldProjectCustom') }]}
          onChange={target.selectProject}
        />
      )}
      {(target.custom || target.projects.length === 0) && (
        <input
          className="input mono"
          aria-label={t('CodingRules.fieldProjectCustom')}
          value={target.path}
          onChange={(event) => target.setPath(event.target.value)}
          placeholder={t('CodingRules.fieldProjectPlaceholder')}
          spellCheck={false}
        />
      )}
      {hint && <span className="coding-rules-field-hint">{t('CodingRules.fieldProjectHint')}</span>}
    </div>
  )
}
