import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'
import { BACKEND_ENTRIES } from './backend-entries.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))

describe('BACKEND_ENTRIES', () => {
  const names = BACKEND_ENTRIES.map(([name]) => name)

  it('names the programs every app carries', () => {
    expect(names).toEqual(expect.arrayContaining(['daemon', 'core', 'mcp', 'web-gateway']))
  })

  it('ships a local package scope so Node need not open files above the app', () => {
    const config = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
    const source = config.match(/^  - from: (\S+)\r?\n    to: backend\/package\.json\r?$/m)?.[1]
    if (!source) throw new Error('Missing backend/package.json in extraResources')
    expect(JSON.parse(readFileSync(new URL('../' + source, import.meta.url), 'utf8'))).toMatchObject({ private: true })
  })

  // The backend for another Linux machine is packaged separately (--linux-backend).
  it('leaves out the Linux-only programs', () => {
    expect(names).not.toContain('backend-tunnel')
    expect(names).not.toContain('backend-control')
  })

  it.each(BACKEND_ENTRIES)('%s has an entry file', (name, entry) => {
    expect(existsSync(path.join(repo, entry)), `${name} -> ${entry}`).toBe(true)
  })

  // Each open conversation runs one or more of these, so what it loads counts many times over.
  it('keeps the agents\' adapters and SQLite out of the MCP helper', async () => {
    const { metafile } = await build({
      entryPoints: [path.join(repo, 'packages/core/src/mcp-main.ts')], outfile: 'mcp.mjs',
      bundle: true, platform: 'node', format: 'esm', target: 'node22', external: ['node-pty'], write: false, metafile: true, logLevel: 'silent'
    })
    const [output] = Object.values(metafile.outputs)
    const loaded = Object.entries(output.inputs).flatMap(([file, { bytesInOutput }]) => bytesInOutput > 0 ? [file] : [])
    expect(loaded.filter((file) => /core\/src\/agents\/.*-adapter\.ts$|(?:^|\/)node_modules\/undici\//.test(file))).toEqual([])
    expect(output.imports.map((entry) => entry.path)).not.toContain('node:sqlite')
  })
})
