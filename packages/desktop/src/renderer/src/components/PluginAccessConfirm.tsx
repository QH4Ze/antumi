import { useId } from 'react'
import { accessAdded, isPinnedPluginEntry, notableEnv, type PluginAccessAdded, type PluginApproval, type PluginInfo, type PluginInspection, type PluginMarketEntry, type PluginInstallSource, type PluginKeptDataChoice, type PluginKeptDataRefusal, type PluginWidenedRefusal, type RpcConnection } from '@antumi/protocol'
import { askConfirm } from '../confirm-dialog'
import { t } from '../i18n'
import { pluginOrigin } from '../plugin-installed-view'
import { pluginName } from '../plugin-name'
import { backgroundText } from '../plugin-events-view'
import { inspectionApproval, marketApproval, packageChanged, updateApproval, withApproval, withKeptData } from '../plugin-approval'
import { PluginAccessList, PluginContributionList, PluginRunsList } from './PluginAccessList'

const NO_ACCESS = { antumi: [], network: [], files: [], processes: [] }

// What a package not installed yet asks for and brings for agents to use. One with code and no access list says so; one
// of data alone has nothing to declare. Its MCP servers and tools go by where they send what agents
// give them, so they are not named again among the rest.
export function PluginReview({ inspection }: { inspection: PluginInspection }) {
  const { mcpServers, env, background } = inspection
  return <>
    <PluginAccessList access={inspection.access ?? (inspection.code ? undefined : NO_ACCESS)} />
    {background && <PluginRunsList lines={[backgroundText(background)]} />}
    {(mcpServers || notableEnv(env ?? []).length > 0) && <PluginAccessList access={{ ...NO_ACCESS, mcpServers, env }} added />}
    <PluginContributionList contributions={inspection.contributions.filter((item) => !mcpServers || (item.kind !== 'mcpServer' && item.kind !== 'tool'))} />
  </>
}

// Installs a package the user picked after showing what it asks for, holding core to that package
// (plugin-approval). Core without plugin-access takes it as before. Null: the user declined, so
// nothing was installed.
export async function installAfterReview(rpc: RpcConnection, source: PluginInstallSource): Promise<PluginInfo | null> {
  if (!rpc.features.includes('plugin-access')) return rpc.call('plugins.install', { source })
  const inspection = await rpc.call('plugins.inspect', { source })
  // A core before approvals does not say what it adds to the installed version: work it out here.
  const installed = rpc.features.includes('plugin-approval') ? null : (await rpc.call('plugins.list', {})).find((plugin) => plugin.id === inspection.id)
  const added = inspection.added ?? (installed ? accessAdded(installed.access, inspection.access) : null)
  const name = pluginName(inspection)
  const confirmed = await askConfirm(added
    ? { title: t('PluginAccess.installNewTitle', { name, version: inspection.version }), message: t('PluginAccess.installNewBody'), confirm: t('PluginAccess.installConfirmAccess'), content: <PluginAccessList access={added} added /> }
    : {
        title: t('PluginAccess.installTitle', { name }),
        message: t('PluginAccess.installBody', { version: inspection.version, code: inspection.code ? t('PluginAccess.hasCode') : t('PluginAccess.noCode') }),
        confirm: t('PluginAccess.installConfirm'),
        content: <PluginReview inspection={inspection} />
      })
  if (!confirmed) return null
  const approval = { ...inspectionApproval(inspection), ...(added ? { added } : {}) }
  return withKeptData((keptData) => withApproval(inspection.id, approval, (shown, acceptAccess) => rpc.call('plugins.install', { source, ...consent(shown, acceptAccess), ...(keptData ? { keptData } : {}) }), askWidened(name, 'install', inspection.version)), askKeptData(name))
}

// Registers a directory the author picked, to run from where it is. The access list is shown as for
// any plugin; a later reload asks nothing, the manifest being the author's own. Null: declined.
export async function installDevAfterReview(rpc: RpcConnection, path: string): Promise<PluginInfo | null> {
  const inspection = await rpc.call('plugins.inspectDev', { path })
  const confirmed = await askConfirm({
    title: t('PluginDev.confirmTitle', { name: pluginName(inspection) }),
    message: t('PluginDev.confirmBody', { version: inspection.version, code: inspection.code ? t('PluginAccess.hasCode') : t('PluginAccess.noCode'), path }),
    confirm: t('PluginDev.confirm'),
    content: <PluginReview inspection={inspection} />
  })
  if (!confirmed) return null
  return withKeptData((keptData) => rpc.call('plugins.installDev', { path, ...(keptData ? { keptData } : {}) }), askKeptData(pluginName(inspection)))
}

// Installs what the market lists. A scanned release shows its pinned access list before anything is
// downloaded, and is held to its hash; an unscanned entry has none to show and says so. Null: the
// user declined.
export async function installFromMarket(rpc: RpcConnection, entry: PluginMarketEntry): Promise<PluginInfo | null> {
  const confirmed = await askConfirm(isPinnedPluginEntry(entry)
    ? {
        title: t('PluginAccess.installTitle', { name: entry.name }),
        message: t('PluginMarket.pinnedBody', { version: entry.version, code: entry.code ? t('PluginAccess.hasCode') : t('PluginAccess.noCode'), at: entry.scanned.at }),
        confirm: t('PluginAccess.installConfirm'),
        content: <PluginAccessList access={{ ...entry.access, env: entry.env }} />
      }
    : { title: t('PluginAccess.installTitle', { name: entry.name }), message: t('PluginMarket.unpinnedBody'), confirm: t('PluginAccess.installConfirm') })
  if (!confirmed) return null
  const approval = isPinnedPluginEntry(entry) ? marketApproval(entry) : undefined
  return withKeptData((keptData) => withApproval(entry.id, approval, (shown, acceptAccess) => rpc.call('plugins.installMarket', { id: entry.id, ...consent(shown, acceptAccess), ...(keptData ? { keptData } : {}) }), askWidened(entry.name, 'install', isPinnedPluginEntry(entry) ? entry.version : '')), askKeptData(entry.name))
}

// Neither is preselected, as when uninstalling; required holds the button until one is picked.
export function KeptDataChoice({ onPick }: { onPick: (choice: PluginKeptDataChoice) => void }) {
  const name = useId()
  return <fieldset className="plugin-data-choice">
    <legend>{t('PluginKeptData.question')}</legend>
    <label><input type="radio" name={name} required onChange={() => onPick('use')} />{t('PluginKeptData.use')}<span className="plugin-data-hint">{t('PluginKeptData.useHint')}</span></label>
    <label><input type="radio" name={name} required onChange={() => onPick('delete')} />{t('PluginKeptData.delete')}<span className="plugin-data-hint">{t('PluginUninstall.deleteHint')}</span></label>
  </fieldset>
}

function askKeptData(name: string): (refusal: PluginKeptDataRefusal) => Promise<PluginKeptDataChoice | null> {
  return async ({ from }) => {
    let choice: PluginKeptDataChoice | null = null
    const confirmed = await askConfirm({
      title: t('PluginKeptData.title', { name }),
      message: !from ? t('PluginKeptData.bodyUnknown') : t('PluginKeptData.body', { origin: from.kind === 'github' ? from.repository : pluginOrigin({ origin: from }).text }),
      confirm: t('PluginAccess.installConfirm'),
      content: <KeptDataChoice onPick={(picked) => { choice = picked }} />
    })
    return confirmed ? choice : null
  }
}

function consent(approval: PluginApproval | undefined, acceptAccess: boolean) {
  return { ...(approval ? { approval } : {}), ...(acceptAccess ? { acceptAccess } : {}) }
}

type Kind = 'install' | 'update' | 'switch' | 'restore'
const TITLE = { restore: 'PluginAccess.restoreTitle', install: 'PluginAccess.installNewTitle', update: 'PluginAccess.updateTitle', switch: 'PluginAccess.switchTitle' } as const
const BODY = { restore: 'PluginAccess.restoreBody', install: 'PluginAccess.installNewBody', update: 'PluginAccess.updateBody', switch: 'PluginAccess.switchBody' } as const
const CONFIRM = { restore: 'PluginAccess.restoreConfirm', install: 'PluginAccess.installConfirmAccess', update: 'PluginAccess.updateConfirm', switch: 'PluginAccess.widenedSwitch' } as const

function askAdded(name: string, kind: Kind, version: string, added: PluginAccessAdded): Promise<boolean> {
  // Installed from the market for the first time, whose list does not say it: that alone is new.
  if (kind === 'install' && added.background && onlyBackground(added)) return askConfirm({ title: t('PluginBackground.installTitle', { name }), message: t('PluginBackground.installBody'), confirm: t('PluginAccess.installConfirmAccess') })
  return askConfirm({ title: t(TITLE[kind], { name, version }), message: t(BODY[kind]), confirm: t(CONFIRM[kind]), content: <PluginAccessList access={added} added /> })
}

function onlyBackground({ antumi, network, files, processes, networkFromSettings, code, mcpServers = [], env = [] }: PluginAccessAdded): boolean {
  return antumi.length + network.length + files.length + processes.length + mcpServers.length + env.length === 0 && !networkFromSettings && !code
}

// What core found a version to add beyond what was shown, listed; a core before approvals names
// nothing, and the dialog can only say there is more.
function askWidened(name: string, kind: Kind, version: string): (refusal: PluginWidenedRefusal | null) => Promise<boolean> {
  return (refusal) => refusal
    ? askAdded(name, kind, refusal.version, refusal.added)
    : askConfirm({ title: t('PluginAccess.widenedTitle', { version }), message: t('PluginAccess.widenedBody', { name }), confirm: t(CONFIRM[kind]) })
}

// A release newer than the row's can come out before the click. Core refuses it and lists it instead:
// go on with that one, asking about whatever it adds. Once only, should it change yet again.
export async function updateAfterReview(rpc: RpcConnection, plugin: PluginInfo): Promise<PluginInfo | null> {
  try {
    return await updateListed(rpc, plugin)
  } catch (error) {
    if (!packageChanged(error)) throw error
    const listed = (await rpc.call('plugins.list', {})).find((entry) => entry.id === plugin.id)
    const next = listed && updateApproval(listed)
    if (!next || next.version === updateApproval(plugin)?.version) throw error
    return updateListed(rpc, listed)
  }
}

async function updateListed(rpc: RpcConnection, plugin: PluginInfo): Promise<PluginInfo | null> {
  const update = (approval: PluginApproval | undefined, acceptAccess: boolean) => rpc.call('plugins.update', { id: plugin.id, ...consent(approval, acceptAccess) })
  // Older core neither reports nor asks: the call goes as it always did.
  if (!rpc.features.includes('plugin-access')) return update(undefined, false)
  const name = pluginName(plugin)
  if (plugin.manifestRecovery === 'verify') {
    return withApproval(plugin.id, { id: plugin.id, version: plugin.version }, update, askWidened(name, 'restore', plugin.version))
  }
  const approval = updateApproval(plugin)
  if (approval?.added && !await askAdded(name, 'update', approval.version, approval.added)) return null
  return withApproval(plugin.id, approval, update, askWidened(name, 'update', plugin.update?.latestVersion ?? ''))
}

export async function rollbackAfterReview(rpc: RpcConnection, plugin: PluginInfo, version: string): Promise<PluginInfo | null> {
  const rollback = (approval: PluginApproval | undefined, acceptAccess: boolean) => rpc.call('plugins.rollback', { id: plugin.id, version, ...consent(approval, acceptAccess) })
  if (!rpc.features.includes('plugin-access')) return rollback(undefined, false)
  const name = pluginName(plugin)
  // The kept version's manifest is core's to read; without that, the dialog cannot say what is added.
  const inspection = rpc.features.includes('plugin-version-inspect') ? await rpc.call('plugins.inspectVersion', { id: plugin.id, version }) : null
  const added = inspection ? inspection.added ?? (rpc.features.includes('plugin-approval') ? null : accessAdded(plugin.access, inspection.access)) : null
  if (added && !await askAdded(name, 'switch', version, added)) return null
  const approval = inspection ? { ...inspectionApproval(inspection), ...(added ? { added } : {}) } : undefined
  return withApproval(plugin.id, approval, rollback, askWidened(name, 'switch', version))
}
