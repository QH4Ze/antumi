import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { isProcessAlive } from './backend-lifecycle'
import {
  collectStopTargets,
  detachedProcessBlockerId,
  macDetachedOwnerController,
  parseMacArgsTable,
  parseMacEnvOwners,
  parseMacProcessTable,
  selectDetachedOwnerRoots,
  type MacProcessRow
} from './detached-owner-processes'

const CONV_A = '11111111-2222-3333-4444-555555555555'
const STAGE_A = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const TERM_B = '66666666-7777-8888-9999-000000000000'

describe('detached ANTUMI_OWNER process inspection', () => {
  it('parses macOS ps process table rows including single-digit days and spaces in paths, rejecting blank comm', () => {
    const output = [
      '  101     1 Mon Dec  5 09:05:01 2026 /opt/homebrew/bin/python3',
      '  202   101 Sun Dec 27 11:40:15 2026 /Applications/My App.app/Contents/MacOS/Helper',
      '  303     1 Sun Dec 27 11:40:15 2026    ',
      '  bad line'
    ].join('\n')
    expect(parseMacProcessTable(output)).toEqual([
      { pid: 101, parentPid: 1, startedAt: 'Mon Dec  5 09:05:01 2026', command: '/opt/homebrew/bin/python3' },
      { pid: 202, parentPid: 101, startedAt: 'Sun Dec 27 11:40:15 2026', command: '/Applications/My App.app/Contents/MacOS/Helper' }
    ])
  })

  it('extracts valid ANTUMI_OWNER only from the env suffix and ignores argv mentions, cleared or invalid values', () => {
    const argsOut = [
      `  101 python3 worker.py`,
      `  102 grep ANTUMI_OWNER=conversation:${CONV_A} file.log`,
      `  103 node server.js`,
      `  104 node bad-owner.js`,
      `  105 node cleared-owner.js`
    ].join('\n')
    const envOut = [
      `  101 python3 worker.py PATH=/usr/bin ANTUMI_OWNER=conversation:${CONV_A}:${STAGE_A} HOME=/Users/me`,
      `  102 grep ANTUMI_OWNER=conversation:${CONV_A} file.log PATH=/usr/bin HOME=/Users/me`,
      `  103 node server.js ANTUMI_OWNER=terminal:invalid ANTUMI_OWNER=terminal:${TERM_B}`,
      `  104 node bad-owner.js ANTUMI_OWNER=not-a-valid-owner`,
      `  105 node cleared-owner.js NOTE=ANTUMI_OWNER=conversation:${CONV_A} ANTUMI_OWNER= HOME=/Users/me`
    ].join('\n')
    const owners = parseMacEnvOwners(envOut, parseMacArgsTable(argsOut))
    expect([...owners]).toEqual([
      [101, `conversation:${CONV_A}:${STAGE_A}`],
      [103, `terminal:${TERM_B}`]
    ])
  })

  it('leaves alone an app opened from a session, and what that app runs', () => {
    const argsOut = ['  101 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '  102 chrome-helper --type=gpu', '  103 node server.js'].join('\n')
    const envOut = [
      `  101 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome ANTUMI_OWNER=terminal:${TERM_B} __CFBundleIdentifier=com.google.Chrome`,
      `  102 chrome-helper --type=gpu __CFBundleIdentifier=com.google.Chrome ANTUMI_OWNER=terminal:${TERM_B}`,
      `  103 node server.js __CFBundleIdentifier=dev.antumi.desktop ANTUMI_OWNER=terminal:${TERM_B}`
    ].join('\n')
    expect([...parseMacEnvOwners(envOut, parseMacArgsTable(argsOut))]).toEqual([[103, `terminal:${TERM_B}`]])
  })

  it('returns detached top-level roots across SIP intermediaries without hiding sibling subtrees', () => {
    const table: MacProcessRow[] = [
      { pid: 10, parentPid: 1, startedAt: 'Sun Dec 27 10:00:00 2026', command: '/bin/zsh' },
      { pid: 20, parentPid: 10, startedAt: 'Sun Dec 27 10:00:01 2026', command: '/Applications/Antumi.app/Contents/MacOS/Antumi' },
      // Sibling of selfPid=20 under the same parent shell (pid 10) must NOT be hidden
      { pid: 25, parentPid: 10, startedAt: 'Sun Dec 27 10:00:03 2026', command: '/opt/homebrew/bin/node' },
      // Active session under daemon (pid 50)
      { pid: 50, parentPid: 1, startedAt: 'Sun Dec 27 10:00:02 2026', command: 'daemon' },
      { pid: 51, parentPid: 50, startedAt: 'Sun Dec 27 10:01:00 2026', command: '/usr/local/bin/claude' },
      { pid: 52, parentPid: 51, startedAt: 'Sun Dec 27 10:01:05 2026', command: '/usr/local/bin/node' },
      // Detached subtree across a SIP-protected /bin/sh intermediary whose env is hidden (100 -> 101 -> 102)
      { pid: 100, parentPid: 1, startedAt: 'Sun Dec 27 10:05:00 2026', command: '/opt/homebrew/bin/node' },
      { pid: 101, parentPid: 100, startedAt: 'Sun Dec 27 10:05:01 2026', command: '/bin/sh' },
      { pid: 102, parentPid: 101, startedAt: 'Sun Dec 27 10:05:02 2026', command: '/opt/homebrew/bin/python3' },
      // Separate detached worker whose recorded parent started later (PID reuse)
      { pid: 200, parentPid: 100, startedAt: 'Sun Dec 27 10:02:00 2026', command: '/opt/homebrew/bin/node' }
    ]
    const owners = new Map<number, string>([
      [10, `terminal:${TERM_B}`], // ancestor of selfPid=20 must be excluded
      [25, `terminal:${TERM_B}`], // sibling under pid 10 stays visible
      [51, `conversation:${CONV_A}`],
      [52, `conversation:${CONV_A}`],
      [100, `conversation:${CONV_A}`],
      [102, `conversation:${CONV_A}`],
      [200, `terminal:${TERM_B}`]
    ])
    expect(selectDetachedOwnerRoots(table, owners, [50], 20)).toEqual([
      { pid: 25, startedAt: 'Sun Dec 27 10:00:03 2026', command: 'node', owner: `terminal:${TERM_B}` },
      { pid: 100, startedAt: 'Sun Dec 27 10:05:00 2026', command: 'node', owner: `conversation:${CONV_A}` },
      { pid: 200, startedAt: 'Sun Dec 27 10:02:00 2026', command: 'node', owner: `terminal:${TERM_B}` }
    ])
  })

  it('re-verifies (pid, startedAt, owner) before stopping and orders owned descendants deepest first', () => {
    const table: MacProcessRow[] = [
      { pid: 100, parentPid: 1, startedAt: 'Sun Dec 27 10:05:00 2026', command: '/bin/sh' },
      { pid: 101, parentPid: 100, startedAt: 'Sun Dec 27 10:05:01 2026', command: '/opt/homebrew/bin/python3' },
      { pid: 102, parentPid: 101, startedAt: 'Sun Dec 27 10:05:02 2026', command: '/opt/homebrew/bin/python3' },
      // PID 300 was reused by an unrelated process with a newer start time
      { pid: 300, parentPid: 1, startedAt: 'Sun Dec 27 11:00:00 2026', command: '/usr/bin/say' }
    ]
    const owners = new Map<number, string>([
      [100, `conversation:${CONV_A}`],
      [101, `conversation:${CONV_A}`],
      [102, `conversation:${CONV_A}`],
      [300, `conversation:${CONV_A}`]
    ])
    const targets = collectStopTargets(table, owners, [
      { pid: 100, startedAt: 'Sun Dec 27 10:05:00 2026', command: 'sh', owner: `conversation:${CONV_A}` },
      { pid: 300, startedAt: 'Sun Dec 27 09:00:00 2026', command: 'node', owner: `conversation:${CONV_A}` }
    ], [], 9999)
    expect(targets.map((row) => row.pid)).toEqual([102, 101, 100])
  })
})

describe('macOS live detached ANTUMI_OWNER process controller', () => {
  const spawnedPids: number[] = []

  afterEach(() => {
    for (const pid of spawnedPids.splice(0)) {
      try { process.kill(pid, 'SIGKILL') } catch {}
    }
  })

  it.skipIf(process.platform !== 'darwin')('finds and stops a real reparented ANTUMI_OWNER process', async () => {
    const owner = `conversation:${randomUUID()}`
    const launcher = spawn(process.execPath, ['-e', `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, __CFBundleIdentifier: 'dev.antumi.desktop', ANTUMI_OWNER: ${JSON.stringify(owner)} }
      });
      child.unref();
      process.stdout.write(String(child.pid));
    `], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    launcher.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8') })
    await new Promise<void>((resolve, reject) => {
      launcher.once('error', reject)
      launcher.once('close', () => resolve())
    })
    const pid = Number(out.trim())
    expect(pid).toBeGreaterThan(0)
    spawnedPids.push(pid)

    const controller = macDetachedOwnerController()
    const listed = (await controller.list([process.pid])).filter((proc) => proc.owner === owner)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ pid, owner })
    expect(detachedProcessBlockerId(listed[0]!)).toBe(`detached:${pid}:${listed[0]!.startedAt}`)

    const survivors = await controller.stop(listed, [process.pid])
    expect(survivors).toEqual([])
    expect(isProcessAlive(pid)).toBe(false)
    expect((await controller.list([process.pid])).filter((proc) => proc.owner === owner)).toEqual([])
  }, 15_000)

  it.skipIf(process.platform !== 'darwin')('keeps tracking and SIGKILLs an owned child reparented to PID 1 when its detached parent exits on SIGTERM', async () => {
    const owner = `conversation:${randomUUID()}`
    // Spawn a detached parent that starts a SIGTERM-ignoring child and exits cleanly on SIGTERM.
    const launcher = spawn(process.execPath, ['-e', `
      const { spawn } = require('node:child_process');
      const parentScript = \`
        const { spawn } = require('node:child_process');
        const child = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 60000); console.log("ready");'], {
          stdio: ['ignore', 'pipe', 'ignore'],
          env: process.env
        });
        child.stdout.once('data', () => {
          console.log(JSON.stringify({ parent: process.pid, child: child.pid }));
        });
        process.on('SIGTERM', () => process.exit(0));
        setTimeout(() => {}, 60000);
      \`;
      const parent = spawn(process.execPath, ['-e', parentScript], {
        detached: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, __CFBundleIdentifier: 'dev.antumi.desktop', ANTUMI_OWNER: ${JSON.stringify(owner)} }
      });
      parent.stdout.once('data', (chunk) => {
        process.stdout.write(chunk);
        parent.unref();
        process.exit(0);
      });
    `], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    launcher.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8') })
    await new Promise<void>((resolve, reject) => {
      launcher.once('error', reject)
      launcher.once('close', () => resolve())
    })
    const { parent: parentPid, child: childPid } = JSON.parse(out.trim()) as { parent: number; child: number }
    expect(parentPid).toBeGreaterThan(0)
    expect(childPid).toBeGreaterThan(0)
    spawnedPids.push(parentPid, childPid)

    const controller = macDetachedOwnerController()
    const listed = (await controller.list([process.pid])).filter((proc) => proc.owner === owner)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.pid).toBe(parentPid)

    const survivors = await controller.stop(listed, [process.pid])
    expect(survivors).toEqual([])
    expect(isProcessAlive(parentPid)).toBe(false)
    expect(isProcessAlive(childPid)).toBe(false)
    expect((await controller.list([process.pid])).filter((proc) => proc.owner === owner)).toEqual([])
  }, 20_000)
})
