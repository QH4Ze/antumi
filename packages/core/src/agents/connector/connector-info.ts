import { readFile, stat } from 'node:fs/promises'
import type { ConnectorInfo, LoadedAdapterManifest } from '@antumi/protocol'
import { connectorIconPath } from './manifest-loader'

// The environment travels to every client with each change, so an icon stays small.
export const CONNECTOR_ICON_MAX_BYTES = 256 * 1024

async function connectorIconDataUrl(file: string): Promise<string | undefined> {
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > CONNECTOR_ICON_MAX_BYTES) return undefined
    const mime = /\.svg$/i.test(file) ? 'image/svg+xml' : 'image/png'
    return `data:${mime};base64,${(await readFile(file)).toString('base64')}`
  } catch {
    return undefined
  }
}

export async function connectorInfo(loaded: LoadedAdapterManifest, found: boolean): Promise<ConnectorInfo> {
  const { manifest } = loaded
  const iconPath = connectorIconPath(loaded)
  const icon = iconPath ? await connectorIconDataUrl(iconPath) : undefined
  const en = manifest.translations?.en
  return {
    id: manifest.id,
    label: manifest.label,
    ...(en?.label ? { labelEn: en.label } : {}),
    ...(icon ? { icon } : {}),
    found,
    ...(manifest.environment.install ? { install: manifest.environment.install } : {}),
    ...(en?.environment?.install ? { installEn: en.environment.install } : {})
  }
}
