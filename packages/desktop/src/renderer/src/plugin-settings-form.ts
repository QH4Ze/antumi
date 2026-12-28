import { acceptsValue, changedBindings, missingSettings, settingRequired, translatedText, type PluginInfo, type PluginPage, type PluginSettingField, type PluginSettingsChange, type PluginSettingsState } from '@antumi/protocol'
import { t } from './i18n'
import { pluginSettingsPage } from './plugin-pages'

// What a plugin's settings dialog holds: the fields it declares, when core serves settings, and its
// settings page, when core serves pages. 设置 is offered when it holds either.
export type PluginSettingsParts = { fields: boolean; page: PluginPage | null }
export function pluginSettingsParts(plugin: Pick<PluginInfo, 'settings' | 'enabled' | 'pages'>, served: { settings: boolean; pages: boolean }): PluginSettingsParts {
  return { fields: served.settings && plugin.settings !== undefined, page: served.pages ? pluginSettingsPage(plugin) : null }
}

export const hasPluginSettings = (parts: PluginSettingsParts): boolean => parts.fields || parts.page !== null

// What the user does to a secret: nothing, a new value, or removal. Its current value never reaches
// the client, only whether one is set.
export type SecretDraft = { edit: 'keep' | 'replace' | 'clear'; value: string }
export type SettingsForm = { values: Record<string, string | boolean>; secrets: Record<string, SecretDraft> }

export function localizedField(field: PluginSettingField, language: string): PluginSettingField {
  const own = translatedText(field, language)
  return { ...own, options: own.options?.map((option) => translatedText(option, language)) }
}

export function initialForm(state: PluginSettingsState): SettingsForm {
  const values: SettingsForm['values'] = {}
  const secrets: SettingsForm['secrets'] = {}
  for (const field of state.fields) {
    if (field.type === 'secret') secrets[field.key] = { edit: 'keep', value: '' }
    else values[field.key] = state.values[field.key] ?? (field.type === 'boolean' ? false : '')
  }
  return { values, secrets }
}

// The fields whose edit makes saving clear the secrets (bindsCredential), so each must be entered again.
export function rebindingFields(state: PluginSettingsState, form: SettingsForm): PluginSettingField[] {
  const changed = changedBindings(state.fields, state.values, form.values)
  return state.fields.filter((field) => changed.includes(field.key))
}

const secretIsSet = (state: PluginSettingsState, form: SettingsForm, key: string): boolean => {
  const draft = form.secrets[key]
  if (draft?.edit === 'replace') return draft.value !== ''
  return draft?.edit !== 'clear' && state.secrets[key] === true && rebindingFields(state, form).length === 0
}

const setSecrets = (state: PluginSettingsState, form: SettingsForm): Set<string> =>
  new Set(state.fields.filter((field) => field.type === 'secret' && secretIsSet(state, form, field.key)).map((field) => field.key))

// The fields that may not be left empty as the form stands: one may be required only while another is empty.
export function requiredFields(state: PluginSettingsState, form: SettingsForm): Set<string> {
  const secrets = setSecrets(state, form)
  return new Set(state.fields.filter((field) => settingRequired(field, form.values, secrets)).map((field) => field.key))
}

// Only what differs from what core holds; a key left out keeps its value.
export function settingsChange(state: PluginSettingsState, form: SettingsForm): PluginSettingsChange {
  const change: PluginSettingsChange = {}
  for (const field of state.fields) {
    if (field.type === 'secret') {
      const draft = form.secrets[field.key]
      if (draft?.edit === 'replace' && draft.value !== '') change[field.key] = draft.value
      else if (draft?.edit === 'clear' && state.secrets[field.key]) change[field.key] = null
      continue
    }
    const value = form.values[field.key]
    if (value !== undefined && value !== (state.values[field.key] ?? (field.type === 'boolean' ? false : ''))) change[field.key] = value
  }
  return change
}

export const settingsDirty = (state: PluginSettingsState, form: SettingsForm): boolean => Object.keys(settingsChange(state, form)).length > 0

// What core would refuse, by field, so it is said at the field before anything is sent.
export function settingsErrors(state: PluginSettingsState, form: SettingsForm): Record<string, string> {
  const errors: Record<string, string> = Object.fromEntries(missingSettings(state.fields, form.values, setSecrets(state, form)).map((key) => [key, t('PluginSettingsForm.required')]))
  for (const field of state.fields) {
    const value = field.type === 'secret' ? undefined : form.values[field.key]
    if (value !== undefined && !acceptsValue(field, value)) errors[field.key] = field.type === 'url' ? t('PluginSettingsForm.invalidUrl') : field.folder ? t('PluginSettingsForm.invalidFolder') : t('PluginSettingsForm.invalidValue')
  }
  return errors
}

// Core names the field by its label at the start of its refusal ("Token 为必填项"): the longest label
// that does, so it is said at that field. null when it speaks of no field.
export function errorField(message: string, fields: readonly PluginSettingField[]): string | null {
  const named = fields.filter((field) => message.startsWith(field.label)).sort((a, b) => b.label.length - a.label.length)[0]
  return named?.key ?? null
}
