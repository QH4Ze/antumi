import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { open, type Entry, type ZipFile } from 'yauzl'
import type { HdcDevice } from './harmony-hdc'

// What a HarmonyOS emulator's own test service (uitest) loads to show its screen and take touches.
// It is Huawei's and closed: read out of the user's own DevEco Studio when needed, never shipped.

const REMOTE = '/data/local/tmp/agent.so'
const MAX_BYTES = 16 * 1024 * 1024

export type Agent = { entry: string; version: string }

export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number))
  for (let part = 0; part < Math.max(left?.length ?? 0, right?.length ?? 0); part += 1) {
    const difference = (left?.[part] ?? 0) - (right?.[part] ?? 0)
    if (difference) return difference
  }
  return 0
}

// The one made for the device's processor and service, as DevEco Studio itself chooses: those from
// 1.2 on need a uitest newer than 6.0.2.1.
export function chooseAgent(entries: readonly string[], device: { x86: boolean; uitest: string }): Agent | null {
  const recent = compareVersions(device.uitest, '6.0.2.1') > 0
  return entries.flatMap((entry) => {
    const match = /^uitest_agent_(x86_)?(\d+(?:\.\d+)+)\.so$/.exec(entry)
    const version = match?.[2]
    return version && Boolean(match[1]) === device.x86 && (recent || compareVersions(version, '1.2.0') < 0) ? [{ entry, version }] : []
  }).sort((a, b) => compareVersions(b.version, a.version))[0] ?? null
}

// Where it listens.
export const agentSocket = ({ version }: Agent) => compareVersions(version, '1.2.0') >= 0 ? 'localabstract:uitest_socket' : 'tcp:8012'

function openZip(file: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    open(file, { lazyEntries: true, autoClose: false }, (error, zip) => (error || !zip ? reject(error ?? new Error('no zip')) : resolve(zip)))
  })
}

function agentEntries(zip: ZipFile): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: Entry[] = []
    zip.on('error', reject)
    zip.on('end', () => resolve(entries))
    zip.on('entry', (entry: Entry) => {
      if (/^uitest_agent_[\w.]+\.so$/.test(entry.fileName)) entries.push(entry)
      zip.readEntry()
    })
    zip.readEntry()
  })
}

function readEntry(zip: ZipFile, entry: Entry): Promise<Buffer> {
  if (entry.uncompressedSize > MAX_BYTES) return Promise.reject(new Error(`${entry.fileName} is too large`))
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) return reject(error ?? new Error('no stream'))
      const chunks: Buffer[] = []
      stream.on('data', (chunk: Buffer) => chunks.push(chunk))
      stream.on('error', reject)
      stream.on('end', () => resolve(Buffer.concat(chunks)))
    })
  })
}

// The jar's agents, kept in a folder named after that very jar.
export async function unpackAgents(jar: string, dir: string): Promise<{ folder: string; entries: string[] }> {
  const { size, mtimeMs } = await stat(jar)
  const identity = createHash('sha256').update(`${jar}\n${size}\n${mtimeMs}`).digest('hex').slice(0, 16)
  const agents = path.join(dir, 'harmony', 'agents')
  const folder = path.join(agents, identity)
  const there = await readdir(folder).catch(() => null)
  if (there) return { folder, entries: there }
  const making = path.join(agents, `${identity}.${process.pid}.tmp`)
  const zip = await openZip(jar)
  try {
    const entries = await agentEntries(zip)
    if (!entries.length) throw new Error('no uitest agent in it')
    await mkdir(making, { recursive: true })
    for (const entry of entries) await writeFile(path.join(making, entry.fileName), await readEntry(zip, entry))
    // Those of a DevEco Studio since updated.
    for (const old of await readdir(agents)) if (path.join(agents, old) !== making) await rm(path.join(agents, old), { recursive: true, force: true })
    await rename(making, folder)
    return { folder, entries: entries.map(({ fileName }) => fileName) }
  } finally {
    zip.close()
    await rm(making, { recursive: true, force: true })
  }
}

// Puts the agent on the device where it is not, and has the service running with it. Answers where
// the service listens.
export async function startAgent(device: HdcDevice, jar: string, dir: string): Promise<string> {
  const about = (await device.shell('uitest --version; uname -m; sha256sum /data/local/tmp/agent.so 2>/dev/null; echo; pidof uitest')).split(/\r?\n/).map((line) => line.trim())
  const { folder, entries } = await unpackAgents(jar, dir)
  const agent = chooseAgent(entries, { uitest: about[0] ?? '', x86: /x86/.test(about[1] ?? '') })
  if (!agent) throw new Error(`no agent for uitest ${about[0]} on ${about[1]}`)
  const file = path.join(folder, agent.entry)
  const wanted = createHash('sha256').update(await readFile(file)).digest('hex')
  if (!about.some((line) => line.startsWith(wanted))) {
    await device.run(['file', 'send', file, REMOTE])
    // One running has loaded the agent that was there before.
    await stopService(device)
  }
  // Running already, it stays as it is: DevEco Studio may be using it too.
  await device.shell('uitest start-daemon singleness &')
  return agentSocket(agent)
}

const stopService = (device: HdcDevice) => device.shell('ps -ef | grep "uitest start-daemon singleness" | grep -v -e grep -e extension-name | while read -r user pid rest; do kill -9 "$pid"; done')
