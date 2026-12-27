import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COMPONENT_BYTES, componentReady, downloadComponent, isServeSimScript, serveSimScript } from './ios-component'
import { abandonedServeSims, parseStarted, serveSimArguments } from './ios-serve-sim'

const UDID = '71C2DE65-D163-4209-AD36-AD12B159434F'

describe('serve-sim', () => {
  it('is started behind a token, for this computer alone, with nothing loaded into apps', () => {
    const args = serveSimArguments('/x/serve-sim.js', UDID, 5123).join(' ')
    expect(args).toContain(`/x/serve-sim.js ${UDID} --require-token `)
    expect(args).toContain('--host 127.0.0.1 --port 5123')
    for (const capability of ['clipboard', 'camera', 'mic']) expect(args).toContain(`--disable ${capability}`)
  })

  it('says where it listens, or what is wrong', () => {
    expect(parseStarted('{"url":"http://127.0.0.1:61819","port":61819,"token":"t"}')).toEqual({ url: 'http://127.0.0.1:61819', token: 't' })
    expect(parseStarted('{"error":"no"}')).toEqual({ error: 'no' })
    expect(parseStarted('{"url":"http://10.0.0.1:1","token":"t"}')).toBeNull()
    expect(parseStarted('Preview')).toBeNull()
  })

  it('left over is ours, this simulator\'s, and has lost its parent', () => {
    const dir = '/Users/a b/.antumi/devices'
    const run = (script: string, udid = UDID) => serveSimArguments(script, udid, 1).join(' ')
    const ours = serveSimScript(dir)
    const ps = [
      `  101     1 /Applications/Antumi.app/Contents/MacOS/Antumi ${run(ours)}`,
      `  102     1 /usr/bin/node ${run(ours.replace('serve-sim-0.16.0', 'serve-sim-0.15.0'))}`,
      // Its device process is there.
      `  103   900 /usr/bin/node ${run(ours)}`,
      `  104     1 /usr/bin/node ${run(ours, 'DA36A167-A2F6-4934-B998-B010E484E4A8')}`,
      // Another home's, and the user's own.
      `  105     1 /usr/bin/node ${run(serveSimScript('/Users/a b/.antumi-demo/devices'))}`,
      `  106     1 node /usr/local/lib/node_modules/@expo/serve-sim/dist/serve-sim.js ${UDID} --require-token -q`,
      `  107     1 vim ${ours}`
    ].join('\n')
    expect(abandonedServeSims(ps, dir, UDID)).toEqual([101, 102])
  })
})

describe('what it is made of', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'antumi-ios-')) })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('is not there until all of it is', async () => {
    expect(COMPONENT_BYTES).toBe(9_394_393)
    expect(await componentReady(dir)).toBe(false)
    const asked: string[] = []
    const wrong: typeof fetch = async (url) => {
      asked.push(String(url))
      return new Response('not it')
    }
    await expect(downloadComponent(dir, { fetch: wrong })).rejects.toThrow('hash')
    expect(asked).toEqual(['https://registry.npmmirror.com/@expo/serve-sim/-/serve-sim-0.16.0.tgz', 'https://registry.npmjs.org/@expo/serve-sim/-/serve-sim-0.16.0.tgz'])
    expect(await readdir(path.join(dir, 'ios'))).toEqual([])
  })

  it('is known by its place', async () => {
    const script = serveSimScript(dir)
    await mkdir(path.dirname(script), { recursive: true })
    await writeFile(script, '')
    expect(await componentReady(dir)).toBe(true)
    expect(isServeSimScript(dir, script)).toBe(true)
    expect(isServeSimScript(`${dir}x`, script)).toBe(false)
  })
})
