import type { PluginSettingField } from '@antumi/protocol'
import { useHostKey } from '../core-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { getLanguage, t } from '../i18n'
import { localizedField } from '../plugin-settings-form'
import { Toggle } from './SettingsControls'
import { ChatPicker } from './ChatPicker'

// One field a plugin declares, as the settings dialog and a view's form both draw it: its label,
// the control its type calls for, its hint and what is wrong with its value. A secret is not one of
// these: it never comes back to be shown, and only the settings dialog has any.
export function PluginFieldRow({ field, required = field.required, value, error, note, disabled, idPrefix, onChange }: {
  field: PluginSettingField
  // As the form stands, where that depends on another field.
  required?: boolean
  value: string | boolean | undefined
  error?: string
  // What Antumi says of the field, below the plugin's own hint.
  note?: string
  disabled?: boolean
  idPrefix: string
  onChange: (value: string | boolean) => void
}) {
  const host = useHostKey()
  const own = localizedField(field, getLanguage())
  const id = `${idPrefix}-${field.key}`
  const described = `${id}-hint`
  const common = { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': described, disabled }
  if (field.type === 'boolean') {
    return <div className="settings-field plugin-setting-toggle">
      <div className="plugin-setting-toggle-text">
        <span id={`${id}-label`} className="settings-field-label">{own.label}</span>
        {own.hint && <p id={described} className="settings-field-hint">{own.hint}</p>}
      </div>
      <Toggle labelId={`${id}-label`} checked={value === true} disabled={disabled} onChange={onChange} />
    </div>
  }
  const text = String(value ?? '')
  const className = own.mono || field.folder ? 'input mono' : 'input'
  let input
  if (field.type === 'textarea') {
    input = <textarea {...common} className={`${className} settings-textarea`} rows={4} value={text} placeholder={own.placeholder} spellCheck={false} onChange={(event) => onChange(event.target.value)} />
  } else if (field.type === 'select') {
    input = <ChatPicker id={id} invalid={Boolean(error)} describedBy={described} label={own.label} value={text} placeholder="" size="field" placement="below" disabled={disabled} onChange={onChange}
      options={[
        ...(!field.required || field.requiredUnless !== undefined ? [{ value: '', label: '—' }] : []),
        ...(text !== '' && !own.options?.some((option) => option.value === text) ? [{ value: text, label: text }] : []),
        ...(own.options?.map((option) => ({ value: option.value, label: option.label })) ?? [])
      ]} />
  } else {
    input = <input {...common} className={className} type={field.type === 'url' ? 'url' : 'text'} value={text} placeholder={own.placeholder} autoComplete="off" spellCheck={false} onChange={(event) => onChange(event.target.value)} />
  }
  if (field.folder && canPickFolder()) {
    input = <div className="plugin-setting-folder">
      {input}
      <button type="button" className="button" disabled={disabled} onClick={() => { void pickFolder(host, text || undefined, own.label).then((picked) => { if (picked) onChange(picked) }) }}>{t('ChatProjects.chooseFolder')}</button>
    </div>
  }
  return <div className="settings-field">
    <label className="settings-field-label" htmlFor={id}>{own.label}{required && <span className="plugin-setting-required" aria-hidden="true"> *</span>}</label>
    {input}
    {own.hint && <p id={described} className="settings-field-hint">{own.hint}</p>}
    {note && <p className="settings-field-hint">{note}</p>}
    {error && <p className="settings-field-hint plugin-setting-error" role="alert">{error}</p>}
  </div>
}
