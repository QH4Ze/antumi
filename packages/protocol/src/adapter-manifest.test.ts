import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { ADAPTER_PROTOCOL, parseAdapterManifest } from './adapter-manifest'

const tiny = { protocol: ADAPTER_PROTOCOL, id: 'tiny', label: 'Tiny', command: { argv: ['tiny', 'acp'] } }
const parse = (value: unknown) => parseAdapterManifest(JSON.stringify(value))

describe('adapter manifests', () => {
  it('needs only an id, a name and a command', () => {
    expect(parse(tiny)).toEqual({ ok: true, manifest: { ...tiny, command: { argv: ['tiny', 'acp'], env: {}, unsetEnv: [] }, modeValues: {}, environment: {} } })
  })

  it('takes what an agent behind a bridge needs, and ignores a field it does not know', () => {
    const parsed = parse({
      ...tiny, command: { argv: ['node', './wrap.mjs'], env: { TINY_QUIET: '1' }, unsetEnv: ['TINY_DEBUG'] },
      modeValues: { ask: 'default', auto: 'acceptEdits' }, environment: { install: 'npm i -g tiny', signIn: 'tiny login' }, icon: 'tiny.png',
      detect: { commands: ['tiny'] }, translations: { en: { label: 'Tiny one' } }, capabilities: { bypass: true }
    })
    expect(parsed).toMatchObject({ ok: true, manifest: { modeValues: { ask: 'default', auto: 'acceptEdits' }, translations: { en: { label: 'Tiny one' } } } })
    expect(parsed.ok && 'capabilities' in parsed.manifest).toBe(false)
  })

  it.each([
    ['protocol', { protocol: 'antumi-adapter/2' }], ['id', { id: 'Tiny_Work' }], ['id', { id: 'a'.repeat(41) }],
    ['command.argv', { command: { argv: [] } }], ['icon', { icon: '../evil.png' }], ['modeValues', { modeValues: { bypass: 'yolo' } }]
  ])('refuses a bad %s, and says which', (field, change) => {
    const parsed = parse({ ...tiny, ...change })
    expect(!parsed.ok && parsed.error).toContain(field)
  })

  it('does not repeat what a broken file holds, which may be a key', () => {
    const parsed = parseAdapterManifest('{"command":{"env":{"API_KEY": secret}}}')
    expect(parsed).toEqual({ ok: false, error: 'manifest.json is not valid JSON' })
  })

  it('reads the template in the repository', async () => {
    const parsed = parseAdapterManifest(await readFile(new URL('../../../templates/connector/manifest.json', import.meta.url), 'utf8'))
    expect(parsed).toMatchObject({ ok: true, manifest: { id: 'example-connector', command: { argv: ['node', './bridge.mjs', 'node', './private-agent.mjs'] } } })
  })
})
