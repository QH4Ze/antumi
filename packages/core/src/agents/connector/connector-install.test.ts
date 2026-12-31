import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ADAPTER_PROTOCOL } from '@antumi/protocol'
import { createConnector, installConnectorFolder, removeConnector } from './connector-install'
import { adaptersDir, loadConnectorManifests } from './manifest-loader'

const manifest = (id: string) => JSON.stringify({
  protocol: ADAPTER_PROTOCOL,
  id,
  label: `Label ${id}`,
  command: { argv: ['node', './bridge.mjs'] }
})

describe('installing a connector folder', () => {
  let root: string
  let source: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'antumi-connector-install-'))
    vi.stubEnv('ANTUMI_HOME', root)
    source = path.join(root, 'picked')
    await mkdir(source, { recursive: true })
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('copies the picked folder into the adapters directory under its manifest id', async () => {
    await writeFile(path.join(source, 'manifest.json'), manifest('echo'))
    await writeFile(path.join(source, 'bridge.mjs'), '// bridge')
    const installed = await installConnectorFolder(source)
    expect(installed.manifest.id).toBe('echo')
    expect(installed.dir).toBe(path.join(adaptersDir(), 'echo'))
    expect(await readFile(path.join(installed.dir, 'bridge.mjs'), 'utf8')).toBe('// bridge')
    const loaded = loadConnectorManifests()
    expect(loaded.problems).toEqual([])
    expect(loaded.manifests.map((each) => each.manifest.id)).toEqual(['echo'])
  })

  it('refuses a folder without a manifest, a manifest that does not parse, and an id already installed', async () => {
    await expect(installConnectorFolder(source)).rejects.toMatchObject({ reason: 'connector-invalid' })
    await writeFile(path.join(source, 'manifest.json'), JSON.stringify({ protocol: ADAPTER_PROTOCOL, id: 'Bad Id' }))
    await expect(installConnectorFolder(source)).rejects.toMatchObject({ reason: 'connector-invalid' })
    await writeFile(path.join(source, 'manifest.json'), manifest('echo'))
    await installConnectorFolder(source)
    const again = path.join(root, 'picked-again')
    await mkdir(again, { recursive: true })
    await writeFile(path.join(again, 'manifest.json'), manifest('echo'))
    await expect(installConnectorFolder(again)).rejects.toMatchObject({ reason: 'connector-exists' })
  })

  it('refuses an id whose target folder already exists, even without a manifest in it', async () => {
    await mkdir(path.join(adaptersDir(), 'echo'), { recursive: true })
    await writeFile(path.join(source, 'manifest.json'), manifest('echo'))
    await expect(installConnectorFolder(source)).rejects.toMatchObject({ reason: 'connector-exists' })
  })

  it('creates a minimal manifest directly from a name and argv, and refuses an existing id', async () => {
    const created = await createConnector({ id: 'direct', label: '直接接入', argv: ['my-agent', 'acp'] })
    expect(created.manifest).toMatchObject({
      protocol: ADAPTER_PROTOCOL,
      id: 'direct',
      label: '直接接入',
      command: { argv: ['my-agent', 'acp'] }
    })
    expect(await readFile(path.join(created.dir, 'manifest.json'), 'utf8')).toContain('"direct"')
    const loaded = loadConnectorManifests()
    expect(loaded.problems).toEqual([])
    expect(loaded.manifests.map((each) => each.manifest.id)).toEqual(['direct'])
    await expect(createConnector({ id: 'direct', label: '再添一次', argv: ['my-agent', 'acp'] })).rejects.toMatchObject({ reason: 'connector-exists' })
  })

  it('removes only the folder of the connector asked, wherever it is', async () => {
    await createConnector({ id: 'keep', label: 'Keep', argv: ['keep'] })
    const { dir } = await createConnector({ id: 'gone', label: 'Gone', argv: ['gone'] })
    await rename(dir, path.join(adaptersDir(), 'renamed'))
    await removeConnector('gone')
    await removeConnector('gone')
    expect(await readdir(adaptersDir())).toEqual(['keep'])
  })

  it('writes a chosen icon beside the manifest and refuses a bad one', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')
    const created = await createConnector({ id: 'with-icon', label: '带图标', argv: ['my-agent', 'acp'], icon: { format: 'png', data: png } })
    expect(created.manifest.icon).toBe('icon.png')
    expect((await readFile(path.join(created.dir, 'icon.png'))).equals(Buffer.from(png, 'base64'))).toBe(true)
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')
    const second = await createConnector({ id: 'with-svg', label: '带 SVG', argv: ['my-agent', 'acp'], icon: { format: 'svg', data: svg } })
    expect(second.manifest.icon).toBe('icon.svg')
    await expect(createConnector({ id: 'bad-icon', label: '坏图标', argv: ['my-agent', 'acp'], icon: { format: 'png', data: Buffer.from('not a png').toString('base64') } })).rejects.toMatchObject({ reason: 'connector-invalid' })
  })
})
