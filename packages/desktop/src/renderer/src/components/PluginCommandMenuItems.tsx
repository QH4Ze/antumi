import { Fragment } from 'react'
import { useCore, useHostKey } from '../core-store'
import { t } from '../i18n'
import { commandArgs, runningKey, menuGroups, PLUGIN_COMMANDS_FEATURE, runPluginCommand, usePluginCommandRuns, type CommandRef, type PluginCommandGroup, type PluginCommandPlace } from '../plugin-command-run'
import { runWithDraft } from '../plugin-draft'
import type { PluginCommandTarget } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { MenuItem } from './ContextMenu'
import { PlugIcon } from './icons'
import { PluginIconMark } from './PluginIconMark'

// The commands plugins list for a place, at the end of its context menu, after a separator.
// Nothing at all when none apply.
export function PluginCommandMenuItems({ place, target, onClose }: { place: PluginCommandPlace; target: PluginCommandTarget; onClose: () => void }) {
  const plugins = useCore((state) => state.plugins)
  const supported = useCore((state) => state.rpc?.features.includes(PLUGIN_COMMANDS_FEATURE) ?? false)
  const groups = menuGroups(plugins, place, supported)
  if (groups.length === 0) return null
  return <>
    <div className="menu-separator" role="separator" />
    <PluginCommandGroups groups={groups} target={target} onClose={onClose} />
  </>
}

// One that reads the draft goes by the composer it was started beside, if any.
export function startCommand(host: HostKey, ref: CommandRef, { target, draft, composer }: { target?: PluginCommandTarget; draft?: true; composer?: string | null }): void {
  if (draft && composer !== undefined) runWithDraft(composer, ref)
  else void runPluginCommand(host, ref, commandArgs(target))
}

// Each plugin's name as a muted line over its commands.
export function PluginCommandGroups({ groups, target, composer, onClose }: { groups: readonly PluginCommandGroup[]; target?: PluginCommandTarget; composer?: string | null; onClose: () => void }) {
  const host = useHostKey()
  const running = usePluginCommandRuns((state) => state.running)
  return <>
    {groups.map((group) => <Fragment key={group.pluginId}>
      <div className="menu-label plugin-menu-label">{group.plugin}</div>
      {group.items.map((item) => {
        const busy = Boolean(running[runningKey(host, group.pluginId, item.id)])
        return <MenuItem key={item.id} label={item.title} icon={item.icon ? <PluginIconMark icon={item.icon} /> : <PlugIcon />} disabled={busy} hint={busy ? t('PluginCommands.runningShort') : null}
          onSelect={() => { onClose(); startCommand(host, { pluginId: group.pluginId, command: item.id, title: item.title }, { target, draft: item.draft, composer }) }} />
      })}
    </Fragment>)}
  </>
}
