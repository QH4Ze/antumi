import { execFile, spawn } from 'node:child_process'
import { access, constants, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const BUNDLE_ID = 'dev.antumi.desktop'

// The .app this process runs from: <bundle>.app/Contents/MacOS/<binary>.
export function bundleOf(executable: string): string | null {
  const bundle = dirname(dirname(dirname(executable)))
  return bundle.endsWith('.app') ? bundle : null
}

// Where a new version waits, and where the one it replaced is put aside, beside the bundle: a
// rename within one folder is atomic and never crosses volumes. Hidden, so the Finder shows one app.
export function stagedPath(bundle: string): string {
  return join(dirname(bundle), `.${basename(bundle, '.app')}-update.app`)
}

export function previousPath(bundle: string, at: number): string {
  return join(dirname(bundle), `.${basename(bundle, '.app')}-previous-${at}.app`)
}

// Why the app cannot replace itself where it runs, or null when it can. One opened from the dmg or
// translocated by Gatekeeper runs from a read-only copy; one in a folder the user may not write
// needs an administrator.
export async function swapBlocked(bundle: string | null): Promise<string | null> {
  if (!bundle) return 'not-a-bundle'
  if (bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return 'read-only'
  try {
    await access(dirname(bundle), constants.W_OK)
    await access(bundle, constants.W_OK)
    return null
  } catch {
    return 'not-writable'
  }
}

async function plistValue(plist: string, key: string): Promise<string> {
  const { stdout } = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])
  return stdout.trim()
}

// Null for an ad-hoc signature, which is what a build made without a certificate has.
async function signingTeamId(bundle: string): Promise<string | null> {
  try {
    const { stderr } = await run('/usr/bin/codesign', ['-dv', '--verbose=4', bundle])
    return /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(stderr)?.[1] ?? null
  } catch {
    return null
  }
}

// What codesign must find in an update of an app signed by this team. The leading = is what makes it
// a requirement rather than the path of a file holding one.
export function teamRequirement(teamId: string): string {
  return `=anchor apple generic and identifier "${BUNDLE_ID}" and certificate leaf[subject.OU] = "${teamId}"`
}

// Copies the app out of the downloaded dmg to the staging path, after checking it is Antumi at the
// version expected, its signature holds, and it is from the running app's team when that has one.
// The copy is written by this process, so it carries no quarantine and opens without Gatekeeper's
// prompt, as the running one did.
export async function stageFromDmg(dmg: string, bundle: string, version: string): Promise<string> {
  const mount = await mkdtemp(join(tmpdir(), 'antumi-update-'))
  await run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount])
  try {
    const app = (await readdir(mount)).find((name) => name.endsWith('.app'))
    if (!app) throw new Error('no-app-in-dmg')
    const source = join(mount, app)
    const plist = join(source, 'Contents', 'Info.plist')
    if ((await plistValue(plist, 'CFBundleIdentifier')) !== BUNDLE_ID) throw new Error('wrong-app')
    if ((await plistValue(plist, 'CFBundleShortVersionString')) !== version) throw new Error('wrong-version')
    const teamId = await signingTeamId(bundle)
    const staged = stagedPath(bundle)
    // Only ever this process's own leftover from an update that did not finish. Not fs.rm: Electron's
    // fs takes Contents/Resources/app.asar for a folder, leaves it, and fails with ENOTEMPTY.
    await run('/bin/rm', ['-rf', staged])
    await run('/usr/bin/ditto', [source, staged])
    try {
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', ...(teamId ? ['-R', teamRequirement(teamId)] : []), staged])
    } catch (error) {
      await run('/bin/rm', ['-rf', staged]).catch(() => {})
      throw error
    }
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', staged]).catch(() => {})
    return staged
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mount]).catch(() => run('/usr/bin/hdiutil', ['detach', mount, '-force'])).catch(() => {})
    await rm(mount, { recursive: true, force: true }).catch(() => {})
  }
}

// Keep the old app aside for rollback until a later cleanup.
export async function swapInto(bundle: string, staged: string, at = Date.now()): Promise<string> {
  const previous = previousPath(bundle, at)
  await rename(bundle, previous)
  try {
    await rename(staged, bundle)
  } catch (error) {
    await rename(previous, bundle)
    throw error
  }
  return previous
}

// Listing the folder around the app can prompt for Documents, Desktop or Downloads.
// Outside Applications, defer cleanup until installation already needs the folder.
export async function leftovers(bundle: string, phase: 'launch' | 'install'): Promise<string[]> {
  const folder = dirname(bundle)
  const cleanup = folder === join('/', 'Applications') || folder === join(homedir(), 'Applications') ? 'launch' : 'install'
  if (phase !== cleanup) return []
  const name = basename(bundle, '.app')
  const entries = await readdir(folder).catch(() => [])
  return entries
    .filter((entry) => entry === `.${name}-update.app` || (entry.startsWith(`.${name}-previous-`) && entry.endsWith('.app')))
    .map((entry) => join(folder, entry))
}

// After the swap the app must start through LaunchServices, not app.relaunch(): a process the old
// one starts stays attributed (TCC) to the renamed, soon trashed, old bundle, and so would the core
// it starts, asking for folder access under both names in turn. A detached shell outlives this
// process, waits up to 30 s for it to exit (the single-instance lock), then opens the new bundle.
// Every value is a positional argument, never part of the script.
const RELAUNCH_SCRIPT = [
  'i=0',
  'while kill -0 "$1" 2>/dev/null; do',
  '  [ "$i" -ge 600 ] && exit 1',
  '  i=$((i + 1))',
  '  /bin/sleep 0.05',
  'done',
  'exec "$3" -n "$2"'
].join('\n')

export async function relaunchBundle(bundle: string, options: { pid?: number; open?: string } = {}): Promise<void> {
  const child = spawn('/bin/sh', ['-c', RELAUNCH_SCRIPT, 'relaunch', String(options.pid ?? process.pid), bundle, options.open ?? '/usr/bin/open'], {
    cwd: '/',
    detached: true,
    stdio: 'ignore'
  })
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  child.unref()
}
