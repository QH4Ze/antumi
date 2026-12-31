import { t } from '../i18n'
import { isMonospace } from '../system-fonts'
import { FamilyPicker } from './ChatFontPicker'

// The font for code and the terminal: the bundled Geist Mono, or a monospaced family installed
// here. Only those are listed: in a proportional font the terminal's columns come apart.
export function CodeFontPicker({ labelId }: { labelId: string }) {
  return (
    <FamilyPicker
      labelId={labelId}
      preference="codeFontFamily"
      title={t('CodeFontPicker.chooseCodeFont')}
      defaultLabel="Geist Mono"
      filter={(families) => families.filter(isMonospace)}
    />
  )
}
