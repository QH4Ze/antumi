import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ADAPTER_PROTOCOL } from '@antumi/protocol'
import { connectorIconPath, loadConnectorManifests, manifestFor, resolveConnectorArgv } from './manifest-loader'

const minimal = (id: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  protocol: ADAPTER_PROTOCOL,
  id,
  label: id,
  command: { argv: [id, 'acp'] },
  ...extra
})

let root: string
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = '' })

const freshRoot = async (): Promise<string> => {
  root = await mkdtemp(path.join(os.tmpdir(), 'antumi-adapters-'))
  return root
}

describe('loading connector manifests', () => {
  it('reads nothing as nothing when there is no adapters folder', async () => {
    const dir = path.join(await freshRoot(), 'not-there')
    expect(await loadConnectorManifests(dir)).toEqual({ manifests: [], problems: [] })
  })

  it('loads valid folders and fills the careful defaults', async () => {
    const dir = await freshRoot()
    await mkdir(path.join(dir, 'beta'), { recursive: true })
    await writeFile(path.join(dir, 'beta', 'manifest.json'), minimal('beta'))
    const loaded = await loadConnectorManifests(dir)
    expect(loaded.problems).toEqual([])
    expect(loaded.manifests).toHaveLength(1)
    expect(loaded.manifests[0]!.manifest.id).toBe('beta')
    expect(loaded.manifests[0]!.manifest.modeValues).toEqual({})
    expect(loaded.manifests[0]!.dir).toBe(path.join(dir, 'beta'))
  })

  it('reports a folder without a manifest, and bad JSON, without hiding the good ones', async () => {
    const dir = await freshRoot()
    await mkdir(path.join(dir, 'empty'), { recursive: true })
    await mkdir(path.join(dir, 'broken'), { recursive: true })
    await writeFile(path.join(dir, 'broken', 'manifest.json'), '{ nope')
    await mkdir(path.join(dir, 'good'), { recursive: true })
    await writeFile(path.join(dir, 'good', 'manifest.json'), minimal('good'))
    await mkdir(path.join(dir, '.hidden'), { recursive: true })
    await writeFile(path.join(dir, '.hidden', 'manifest.json'), minimal('hidden'))
    const loaded = await loadConnectorManifests(dir)
    expect(loaded.manifests.map((each) => each.manifest.id)).toEqual(['good'])
    expect(loaded.problems.map((each) => path.basename(each.dir)).sort()).toEqual(['broken', 'empty'])
    expect(loaded.problems.find((each) => each.dir.endsWith('empty'))?.error).toContain('manifest.json')
  })

  it('lets the first folder in name order keep a duplicated id', async () => {
    const dir = await freshRoot()
    for (const [folder, id] of [['zzz', 'same'], ['aaa', 'same']] as const) {
      await mkdir(path.join(dir, folder), { recursive: true })
      await writeFile(path.join(dir, folder, 'manifest.json'), minimal(id))
    }
    const loaded = await loadConnectorManifests(dir)
    expect(loaded.manifests.map((each) => each.manifest.id)).toEqual(['same'])
    expect(loaded.manifests[0]!.dir.endsWith('aaa')).toBe(true)
    expect(loaded.problems).toHaveLength(1)
    expect(loaded.problems[0]!.error).toContain("already taken")
  })

  it('refuses a manifest of another protocol version as a problem, not a crash', async () => {
    const dir = await freshRoot()
    await mkdir(path.join(dir, 'v2'), { recursive: true })
    await writeFile(path.join(dir, 'v2', 'manifest.json'), JSON.stringify({ ...JSON.parse(minimal('v2')), protocol: 'antumi-adapter/2' }))
    const loaded = await loadConnectorManifests(dir)
    expect(loaded.manifests).toEqual([])
    expect(loaded.problems).toHaveLength(1)
  })
})

describe('picking the manifest a conversation runs', () => {
  const two = [
    { manifest: { id: 'one' } as never, dir: '/a/one' },
    { manifest: { id: 'two' } as never, dir: '/a/two' }
  ]

  it('names the backend, takes the only one when it names none, and nothing when it cannot', () => {
    expect(manifestFor(two, 'two')?.dir).toBe('/a/two')
    expect(manifestFor(two, 'gone')).toBeNull()
    expect(manifestFor([two[0]!], null)?.dir).toBe('/a/one')
    expect(manifestFor(two, null)).toBeNull()
    expect(manifestFor([], 'one')).toBeNull()
  })
})

describe('resolving what a connector starts', () => {
  it('keeps a bare name for PATH and resolves a bridge beside the manifest', () => {
    expect(resolveConnectorArgv({ argv: ['doubao', 'acp', 'serve'] }, '/home/x/adapters/doubao')).toEqual({ command: 'doubao', args: ['acp', 'serve'] })
    // A bare token stays a bare token: only what looks like a path resolves in the connector folder.
    expect(resolveConnectorArgv({ argv: ['node', './wrap.mjs'] }, '/home/x/adapters/doubao')).toEqual({ command: 'node', args: [path.resolve('/home/x/adapters/doubao', './wrap.mjs')] })
    expect(resolveConnectorArgv({ argv: ['./wrap.mjs'] }, '/home/x/adapters/doubao')).toEqual({ command: path.resolve('/home/x/adapters/doubao', './wrap.mjs'), args: [] })
    const absolute = path.resolve('/opt/tools/agent')
    expect(resolveConnectorArgv({ argv: [absolute, 'acp'] }, '/home/x')).toEqual({ command: absolute, args: ['acp'] })
  })

  it('leaves alone an argument that only holds a slash, as a package, a model or a URL does', () => {
    for (const argv of [['npx', '-y', '@scope/agent-acp'], ['agent', 'acp', '--model', 'openai/gpt'], ['agent', '--url=https://a.b/c'], ['agent', '/flag']]) {
      expect(resolveConnectorArgv({ argv }, '/home/x/adapters/one')).toEqual({ command: argv[0], args: argv.slice(1) })
    }
  })

  it('takes ~/ as the home folder, and a command that is a relative path as the connector\'s own', () => {
    expect(resolveConnectorArgv({ argv: ['~/bin/agent', '~/config.json'] }, '/x')).toEqual({ command: path.join(os.homedir(), 'bin/agent'), args: [path.join(os.homedir(), 'config.json')] })
    expect(resolveConnectorArgv({ argv: ['bin/agent'] }, path.resolve('/x')).command).toBe(path.resolve('/x', 'bin/agent'))
  })

  it('keeps the icon inside the connector folder', () => {
    const loaded = { manifest: { icon: 'icon.png' } as never, dir: '/home/x/adapters/one' }
    expect(connectorIconPath(loaded)).toBe(path.resolve('/home/x/adapters/one', 'icon.png'))
    expect(connectorIconPath({ manifest: {} as never, dir: '/home/x/adapters/one' })).toBeNull()
  })
})