import { useRef, useState } from 'react'
import type { PluginCommandTarget } from '@antumi/protocol'
import { useCore, useHostKey } from '../core-store'
import { t, useLocale } from '../i18n'
import { pluginButtons, toolbarGroups, type PluginButtonPlace } from '../plugin-buttons'
import { commandKey, runningKey, PLUGIN_COMMANDS_FEATURE, usePluginCommandRuns } from '../plugin-command-run'
import { useHostPreferences } from '../host-preferences'
import { ContextMenu, type MenuPoint } from './ContextMenu'
import { PuzzleIcon } from './icons'
import { PluginCommandGroups, startCommand } from './PluginCommandMenuItems'
import { PluginIconMark } from './PluginIconMark'
import { Spinner } from './Spinner'
import './plugin-buttons.css'

// The buttons plugins put in the title bar or around the composer, drawn by Antumi: an icon each,
// and one menu of them all where they do not all fit. Which is which in a narrow window is the
// stylesheet's: a second button or more gives way to the menu. composer: the one they are beside,
// null for a new conversation's, where only commands that read the draft have something to act on.
export function PluginButtons({ place, target, composer, side }: { place: PluginButtonPlace; target?: PluginCommandTarget; composer?: string | null; side?: 'top' | 'top-end' }) {
  const host = useHostKey()
  const running = usePluginCommandRuns((state) => state.running)
  const trigger = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<MenuPoint | null>(null)
  const { plugins, supported, hidden } = useButtonPlugins()
  const { inline, groups, more } = pluginButtons(plugins, place, supported, hidden, composer === null)
  if (inline.length === 0) return null
  const start = side === 'top'
  return <span className="plugin-buttons" data-place={place} role="group" aria-label={t('PluginButtons.group')}>
    {inline.map(({ pluginId, plugin, command, title, icon, draft }) => {
      const busy = Boolean(running[runningKey(host, pluginId, command)])
      // A plugin named as its one command is says it once.
      const named = plugin === title
      // Not disabled while it runs: that would drop the focus, and a second start is refused anyway.
      return <button key={commandKey(pluginId, command)} type="button" className="tool-button" aria-label={named ? title : t('PluginButtons.of', { title, plugin })}
        aria-busy={busy} aria-disabled={busy} data-tooltip={busy ? t('PluginCommands.running', { title }) : named ? title : `${title} · ${plugin}`} data-tooltip-side={side}
        onClick={() => startCommand(host, { pluginId, command, title }, { target, draft, composer })}>
        {busy ? <Spinner /> : <PluginIconMark icon={icon} />}
      </button>
    })}
    {(more || inline.length > 1) && <button ref={trigger} type="button" className="tool-button plugin-buttons-more" data-narrow-only={more ? undefined : ''}
      aria-label={t('PluginButtons.all')} aria-haspopup="menu" aria-expanded={at !== null} data-tooltip={t('PluginButtons.all')} data-tooltip-side={side}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        setAt(at ? null : { x: start ? box.left : box.right, y: side ? box.top : box.bottom + 4 })
      }}>
      <PuzzleIcon />
    </button>}
    {at && <ContextMenu at={at} align={start ? 'start' : 'end'} above={side !== undefined} trigger={trigger.current} label={t('PluginButtons.all')} onClose={() => setAt(null)}>
      <PluginCommandGroups groups={groups} target={target} composer={composer} onClose={() => setAt(null)} />
    </ContextMenu>}
  </span>
}

// The toolbar's commands in the composer's + menu, for a chat too narrow to spare the buttons any room:
// the stylesheet shows one or the other.
export function PluginAddMenuItems({ target, composer, onClose }: { target?: PluginCommandTarget; composer: string | null; onClose: () => void }) {
  const { plugins, supported, hidden } = useButtonPlugins()
  const groups = toolbarGroups(plugins, supported, hidden, composer === null)
  if (groups.length === 0) return null
  return <div className="plugin-add-items" role="menu" aria-label={t('PluginButtons.group')}>
    <div className="menu-separator" role="separator" />
    <PluginCommandGroups groups={groups} target={target} composer={composer} onClose={onClose} />
  </div>
}

function useButtonPlugins() {
  const plugins = useCore((state) => state.plugins)
  const supported = useCore((state) => state.rpc?.features.includes(PLUGIN_COMMANDS_FEATURE) ?? false)
  const hidden = useHostPreferences((state) => state.hiddenPluginButtons)
  useLocale((state) => state.language)
  return { plugins, supported, hidden }
}
