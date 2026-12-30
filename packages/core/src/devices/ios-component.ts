import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path/posix'
import { downloadPackage, type PinnedDownload } from './component-download'

// serve-sim, which shows and drives a simulator, and the one package it loads as it runs: its
// others are bundled into it. As their authors published them, unchanged.

const PACKAGES = [
  {
    name: '@expo/serve-sim', version: '0.16.0', bytes: 9_357_641,
    integrity: 'sha512-VTFTNRpMBNcBh7lIwK6XNXClY07DLkfpChWS1DSaPBKfjJAjmykG+rnTHFXxqi0/wbub4Zwi7s2L41hm787iPQ=='
  },
  {
    name: 'ws', version: '8.23.4', bytes: 36_752,
    integrity: 'sha512-fCvBW950sCPQdxt9hnxMvBNfEuoVX+yoX47AfFV1lrNkH2UVa51ek9M44MbNYqJ8yL6akB3JNdzSYGjeDv3DMw=='
  }
] as const

const REGISTRIES = ['https://registry.npmmirror.com', 'https://registry.npmjs.org']

export const COMPONENT_BYTES = PACKAGES.reduce((sum, { bytes }) => sum + bytes, 0)

const PREFIX = 'serve-sim-'
const folder = (dir: string) => path.join(dir, 'ios')
const current = (dir: string) => path.join(folder(dir), `${PREFIX}${PACKAGES.map(({ version }) => version).join('-')}`)

const SCRIPT = 'node_modules/@expo/serve-sim/dist/serve-sim.js'

export const serveSimScript = (dir: string) => path.join(current(dir), SCRIPT)

// Any version's, in the command line of a serve-sim started from this folder.
export function isServeSimScript(dir: string, file: string): boolean {
  return file.startsWith(path.join(folder(dir), PREFIX)) && file.endsWith(`/${SCRIPT}`)
}

export async function componentReady(dir: string): Promise<boolean> {
  return stat(serveSimScript(dir)).then((info) => info.isFile(), () => false)
}

export async function downloadComponent(dir: string, options: Pick<PinnedDownload, 'signal' | 'progress' | 'fetch'>): Promise<void> {
  const target = current(dir)
  await mkdir(folder(dir), { recursive: true })
  const aside = await mkdtemp(`${target}.partial-`)
  try {
    let before = 0
    for (const { name, version, integrity, bytes } of PACKAGES) {
      const done = before
      await downloadPackage(path.join(aside, 'node_modules', name), {
        urls: REGISTRIES.map((registry) => `${registry}/${name}/-/${path.basename(name)}-${version}.tgz`),
        pin: { integrity }, maxBytes: bytes,
        ...options, progress: (received) => options.progress?.(done + received)
      })
      before += bytes
    }
    await rm(target, { recursive: true, force: true })
    await rename(aside, target)
  } finally {
    await rm(aside, { recursive: true, force: true })
  }
  // Earlier versions, and what a download that was cut off left.
  for (const name of await readdir(folder(dir))) {
    if (name.startsWith(PREFIX) && !name.endsWith('.log') && name !== path.basename(target)) await rm(path.join(folder(dir), name), { recursive: true, force: true })
  }
}
