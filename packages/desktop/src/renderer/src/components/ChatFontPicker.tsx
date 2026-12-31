import { t, tr } from '../i18n'
import { useCallback, useState, type KeyboardEvent, type ReactNode } from 'react'
import { setPreference, usePreferences } from '../preferences'
import { cssFontFamily, systemFontFamilies } from '../system-fonts'
import { CheckIcon, ChevronDownIcon } from './icons'
import { Popover } from './Popover'
import { Segmented } from './SettingsControls'

type Listing = { state: 'loading' } | { state: 'ready'; families: readonly string[] } | { state: 'unavailable' }

// The installed families to pick a font from, each shown in itself, and `sample` beside it in it
// too: a family without its glyphs shows it in the fallback, and so gives itself away. A name
// typed that is not listed can still be used: where the browser cannot list fonts, that is the only way.
function FontList({ current, onPick, listing, sample }: { current: string; onPick: (family: string) => void; listing: Listing; sample?: string }) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const families = listing.state === 'ready' ? listing.families : []
  const shown = needle ? families.filter((family) => family.toLowerCase().includes(needle)) : families
  const typed = query.trim()
  const offerTyped = typed !== '' && !families.some((family) => family.toLowerCase() === typed.toLowerCase())
  const onKey = (event: KeyboardEvent) => {
    const first = offerTyped ? typed : shown[0]
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && first) {
      event.preventDefault()
      onPick(first)
    }
  }
  return (
    <div className="font-picker">
      <input
        className="input menu-search"
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKey}
        placeholder={listing.state === 'unavailable' ? t('ChatFontPicker.cannotReadSystemFontsEnterAFontName') : t('ChatFontPicker.searchFontsEnterToSelectTheFirst')}
        aria-label={t('ChatFontPicker.searchFonts')}
      />
      {listing.state === 'loading' && <p className="font-picker-note">{t('ChatFontPicker.loadingSystemFonts')}</p>}
      <ul className="menu-list font-picker-list">
        {offerTyped && (
          <li>
            <button type="button" className="menu-item" onClick={() => onPick(typed)}>
              <span className="menu-item-title">{tr('ChatFontPicker.use', { typed: typed })}</span>
            </button>
          </li>
        )}
        {shown.map((family) => (
          <li key={family}>
            <button type="button" className="menu-item" onClick={() => onPick(family)}>
              <span className="menu-item-title" style={{ fontFamily: cssFontFamily(family) }}>{family}</span>
              {sample && <span className="font-picker-sample" style={{ fontFamily: `${cssFontFamily(family)}, serif` }}>{sample}</span>}
              {family === current && <span className="menu-check"><CheckIcon /></span>}
            </button>
          </li>
        ))}
      </ul>
      {listing.state === 'ready' && shown.length === 0 && !offerTyped && <p className="font-picker-note">{t('ChatFontPicker.noMatchingFonts')}</p>}
    </div>
  )
}

function FontPicker({ family, title, custom, filter, sample, onPick, children }: {
  family: string
  title: string
  custom: boolean
  filter?: (families: readonly string[]) => readonly string[]
  sample?: string
  onPick: (family: string) => void
  children: (openList: () => void, close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [listing, setListing] = useState<Listing>({ state: 'loading' })
  const close = useCallback(() => setOpen(false), [])
  // Listed on the click that opens it: Chromium lists fonts only for a user's gesture.
  const openList = () => {
    setOpen(true)
    if (listing.state === 'ready') return
    setListing({ state: 'loading' })
    void systemFontFamilies().then((found) => setListing(found ? { state: 'ready', families: filter ? filter(found) : found } : { state: 'unavailable' }))
  }
  return (
    <div className="font-picker-control">
      {children(openList, close)}
      {(custom || open) && (
        <span className="menu-anchor">
          <button
            type="button"
            className="button ghost font-picker-button"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => (open ? close() : openList())}
          >
            <span style={family ? { fontFamily: cssFontFamily(family) } : undefined}>{family || t('ChatFontPicker.chooseFont')}</span>
            <ChevronDownIcon />
          </button>
          {open && (
            <Popover label={title} onClose={close}>
              <FontList
                current={family}
                listing={listing}
                sample={sample}
                onPick={(picked) => {
                  onPick(picked)
                  close()
                }}
              />
            </Popover>
          )}
        </span>
      )}
    </div>
  )
}

// The chat preset remembers the last custom font even when another preset is active.
export function ChatFontPicker({ labelId }: { labelId: string }) {
  const font = usePreferences((s) => s.chatFont)
  const family = usePreferences((s) => s.chatFontFamily)
  return (
    <FontPicker
      family={family}
      title={t('ChatFontPicker.chooseChatFont')}
      custom={font === 'custom'}
      onPick={(picked) => {
        setPreference('chatFontFamily', picked)
        setPreference('chatFont', 'custom')
      }}
    >
      {(openList) => (
        <Segmented
          labelId={labelId}
          value={font}
          onChange={(next) => {
            if (next === 'custom' && !family) return openList()
            setPreference('chatFont', next)
          }}
          options={[
            { value: 'system', label: t('ChatFontPicker.system') },
            { value: 'serif', label: t('ChatFontPicker.serif') },
            { value: 'custom', label: t('ChatFontPicker.other') }
          ]}
        />
      )}
    </FontPicker>
  )
}

export function FamilyPicker({ labelId, preference, title, defaultLabel, filter, sample }: {
  labelId: string
  preference: 'chatCjkFontFamily' | 'codeCjkFontFamily' | 'codeFontFamily'
  title: string
  defaultLabel: string
  filter: (families: readonly string[]) => readonly string[]
  sample?: string
}) {
  const family = usePreferences((s) => s[preference])
  return (
    <FontPicker family={family} title={title} custom={Boolean(family)} filter={filter} sample={sample} onPick={(picked) => setPreference(preference, picked)}>
      {(openList, close) => (
        <Segmented
          labelId={labelId}
          value={family ? 'custom' : 'default'}
          onChange={(next) => {
            if (next === 'custom') return openList()
            close()
            setPreference(preference, '')
          }}
          options={[
            { value: 'default', label: defaultLabel },
            { value: 'custom', label: t('ChatFontPicker.other') }
          ]}
        />
      )}
    </FontPicker>
  )
}
