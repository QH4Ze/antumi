import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ADAPTER_PROTOCOL, parseAdapterManifest, type AdapterManifest, type LoadedAdapterManifest } from '@antumi/protocol'
import { Rejection } from '../../rejection'
import { CONNECTOR_ICON_MAX_BYTES } from './connector-info'
import { adaptersDir, loadConnectorManifests } from './manifest-loader'

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
const missing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

const exists = (target: string): Promise<boolean> => stat(target).then(() => true, (error: unknown) => {
  if (missing(error)) return false
  throw error
})

// The folder a new connector goes in. Nothing already there is written over.
async function freeFolder(id: string): Promise<string> {
  const installed = loadConnectorManifests().manifests.find((each) => each.manifest.id === id)
  const target = path.join(adaptersDir(), id)
  if (installed || await exists(target)) throw new Rejection('connector-exists', `已有标识为「${id}」的接入：${installed?.dir ?? target}`)
  return target
}

// Copied whole, as a bridge ships beside its manifest.
export async function installConnectorFolder(source: string): Promise<LoadedAdapterManifest> {
  const dir = path.resolve(source)
  const text = await readFile(path.join(dir, 'manifest.json'), 'utf8').catch((error: unknown) => {
    throw new Rejection('connector-invalid', missing(error) ? `这个文件夹里没有 manifest.json：${dir}` : messageOf(error))
  })
  const parsed = parseAdapterManifest(text)
  if (!parsed.ok) throw new Rejection('connector-invalid', parsed.error)
  const target = await freeFolder(parsed.manifest.id)
  await mkdir(adaptersDir(), { recursive: true, mode: 0o700 })
  try {
    await cp(dir, target, { recursive: true, errorOnExist: true, force: false })
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(() => {})
    throw new Rejection('connector-invalid', messageOf(error))
  }
  return { manifest: parsed.manifest, dir: target }
}

function connectorIconFile(icon: { format: 'png' | 'svg'; data: string }): { name: string; bytes: Buffer } {
  const bytes = Buffer.from(icon.data, 'base64')
  const valid = icon.format === 'png' ? bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) : /<svg[\s>]/i.test(bytes.toString('utf8'))
  if (!valid || bytes.length > CONNECTOR_ICON_MAX_BYTES) throw new Rejection('connector-invalid', '图标要是 256 KiB 以内的 PNG 或 SVG')
  return { name: `icon.${icon.format}`, bytes }
}

export async function createConnector({ id, label, argv, icon }: { id: string; label: string; argv: string[]; icon?: { format: 'png' | 'svg'; data: string } }): Promise<LoadedAdapterManifest> {
  const iconFile = icon ? connectorIconFile(icon) : null
  const target = await freeFolder(id)
  const written = JSON.stringify({ protocol: ADAPTER_PROTOCOL, id, label, command: { argv }, ...(iconFile ? { icon: iconFile.name } : {}) } satisfies Partial<Record<keyof AdapterManifest, unknown>>, null, 2)
  const parsed = parseAdapterManifest(written)
  if (!parsed.ok) throw new Rejection('connector-invalid', parsed.error)
  await mkdir(target, { recursive: true, mode: 0o700 })
  try {
    if (iconFile) await writeFile(path.join(target, iconFile.name), iconFile.bytes, { flag: 'wx' })
    await writeFile(path.join(target, 'manifest.json'), `${written}\n`, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(() => {})
    throw new Rejection('connector-invalid', messageOf(error))
  }
  return { manifest: parsed.manifest, dir: target }
}

// Its folder goes, bridge and all: the user is asked first, and told so. One already gone is done.
export async function removeConnector(id: string): Promise<void> {
  const installed = loadConnectorManifests().manifests.find((each) => each.manifest.id === id)
  if (installed) await rm(installed.dir, { recursive: true, force: true })
}
