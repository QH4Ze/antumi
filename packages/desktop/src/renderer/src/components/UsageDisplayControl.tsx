import { t } from '../i18n'
import { setPreference, usePreferences } from '../preferences'
import { Segmented } from './SettingsControls'

export function UsageDisplayControl({ labelId }: { labelId: string }) {
  const display = usePreferences((s) => s.usageDisplay)
  return (
    <Segmented
      labelId={labelId}
      value={display}
      onChange={(next) => setPreference('usageDisplay', next)}
      options={[
        { value: 'used', label: t('SettingsPage.used') },
        { value: 'remaining', label: t('SettingsPage.remaining') }
      ]}
    />
  )
}
