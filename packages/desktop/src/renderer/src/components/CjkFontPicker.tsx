import { t } from '../i18n'
import { chineseFamilies } from '../system-fonts'
import { FamilyPicker } from './ChatFontPicker'

const SAMPLE = '你好，世界'

// The family Chinese is set in, apart from the Latin font: the one that goes with it by default, or
// one installed here that has Chinese, each listed with a line of it in itself.
export function CjkFontPicker({ labelId, preference, title }: {
  labelId: string
  preference: 'chatCjkFontFamily' | 'codeCjkFontFamily'
  title: string
}) {
  return (
    <FamilyPicker
      labelId={labelId}
      preference={preference}
      title={title}
      defaultLabel={t('CjkFontPicker.default')}
      filter={chineseFamilies}
      sample={SAMPLE}
    />
  )
}
