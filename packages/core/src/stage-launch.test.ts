import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { foldersInUse, launchDir, launchLeftovers, onlyGrantedTo, parseWhoami, privateDir, removeLaunch, writePrivateFile } from './stage-launch'

let root: string
beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), 'antumi-launch-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const stage = (stageId = 's1') => ({ sessionsRoot: root, conversationId: 'c1', stageId })
const mode = (file: string) => statSync(file).mode & 0o777

describe('a stage launch folder', () => {
  it.skipIf(process.platform === 'win32')('is the user\'s alone, an old one made so too, its files written once', async () => {
    const dir = launchDir(stage())
    mkdirSync(dir, { recursive: true, mode: 0o755 })
    await privateDir(dir)
    expect(mode(dir)).toBe(0o700)
    const file = path.join(dir, 'provider.json')
    await writePrivateFile(file, '{"key":"sk"}')
    expect(mode(file)).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toBe('{"key":"sk"}')
    // One already there may be another process's: never written over.
    await expect(writePrivateFile(file, 'other')).rejects.toThrow()
    expect(readFileSync(file, 'utf8')).toBe('{"key":"sk"}')
  })

  it.skipIf(process.platform === 'win32')('refuses a link in its place', async () => {
    const elsewhere = path.join(root, 'elsewhere')
    mkdirSync(elsewhere)
    const dir = launchDir(stage())
    mkdirSync(path.dirname(dir), { recursive: true })
    symlinkSync(elsewhere, dir)
    await expect(privateDir(dir)).rejects.toThrow(/不是普通文件夹/)
  })

  it('on Windows, takes inheritance off and grants the user alone, or refuses', async () => {
    const dir = path.join(root, 'w')
    const calls: string[][] = []
    const sid = 'S-1-5-21-1-2-3-1001'
    const run = (sddl: string) => async (file: string, args: readonly string[]) => {
      calls.push([file, ...args])
      if (file === 'whoami') return '"desktop-1\\ann","S-1-5-21-1-2-3-1001"\r\n'
      if (args[1] === '/save' && args[2]) writeFileSync(args[2], `w\r\n${sddl}\r\n`, 'utf16le')
      return 'processed file'
    }
    await privateDir(dir, 'win32', run(`D:PAI(A;OICI;FA;;;${sid})`))
    expect(calls).toContainEqual(['icacls', dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`])
    const saved = calls.find((call) => call[2] === '/save')?.[3]
    if (!saved) throw new Error('icacls /save was not called')
    expect(existsSync(saved)).toBe(false)
    await expect(privateDir(dir, 'win32', run(`D:PAI(A;OICI;FA;;;${sid})(A;OICI;FA;;;S-1-5-32-545)`))).rejects.toThrow(/只有当前用户/)
    await expect(privateDir(dir, 'win32', async () => { throw new Error('no whoami') })).rejects.toThrow(/读不到当前 Windows 用户/)
  })

  it.skipIf(process.platform !== 'win32')('protects a folder whose name is outside the Windows console code page', async () => {
    const dir = path.join(root, '启动-文件夹')
    await privateDir(dir, 'win32')
    expect(statSync(dir).isDirectory()).toBe(true)
  })

  it('reads the account and saved icacls ACLs', () => {
    expect(parseWhoami('"pc\\ann","S-1-5-21-9-1001"\r\n')).toEqual({ name: 'pc\\ann', sid: 'S-1-5-21-9-1001' })
    expect(parseWhoami('')).toBeNull()
    const sid = 'S-1-5-21-9-1001'
    const saved = (sddl: string) => `C:\\文件夹\r\n${sddl}\r\n`
    expect(onlyGrantedTo('\uFEFF' + saved(`D:PAI(A;OICI;FA;;;${sid})`), sid)).toBe(true)
    expect(onlyGrantedTo(saved(`D:AI(A;OICI;FA;;;${sid})`), sid)).toBe(false)
    expect(onlyGrantedTo(saved(`D:PAI(A;OICI;FA;;;${sid})(A;OICI;FA;;;S-1-5-32-545)`), sid)).toBe(false)
    expect(onlyGrantedTo(saved(`D:PAI(D;OICI;FA;;;${sid})`), sid)).toBe(false)
    expect(onlyGrantedTo(saved(`D:PAI(A;OICI;FR;;;${sid})`), sid)).toBe(false)
    expect(onlyGrantedTo(saved(`D:PAI(A;FA;;;${sid})`), sid)).toBe(false)
    expect(onlyGrantedTo('Successfully processed 0 files', sid)).toBe(false)
    // The built-in Administrator and SYSTEM are saved by their SDDL names, and only theirs.
    expect(onlyGrantedTo(saved('D:PAI(A;OICI;FA;;;LA)'), 'S-1-5-21-9-500')).toBe(true)
    expect(onlyGrantedTo(saved('D:PAI(A;OICI;FA;;;SY)'), 'S-1-5-18')).toBe(true)
    expect(onlyGrantedTo(saved('D:PAI(A;OICI;FA;;;LA)'), sid)).toBe(false)
    expect(onlyGrantedTo(saved('D:PAI(A;OICI;FA;;;SY)'), 'S-1-5-21-9-500')).toBe(false)
  })

  it('lists what stages left, and removes one', async () => {
    mkdirSync(launchDir(stage('s1')), { recursive: true })
    mkdirSync(launchDir(stage('s2')), { recursive: true })
    writeFileSync(path.join(root, 'c1', 'chat.jsonl'), '')
    expect((await launchLeftovers(root)).map((left) => left.stageId).sort()).toEqual(['s1', 's2'])
    await removeLaunch(stage('s1'))
    expect((await launchLeftovers(root)).map((left) => left.stageId)).toEqual(['s2'])
    expect(await launchLeftovers(path.join(root, 'missing'))).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('fails a look it could not take, rather than finding nothing', async () => {
    mkdirSync(launchDir(stage('s1')), { recursive: true })
    chmodSync(path.join(root, 'c1', 'launch'), 0o000)
    try {
      await expect(launchLeftovers(root)).rejects.toThrow()
    } finally {
      chmodSync(path.join(root, 'c1', 'launch'), 0o700)
    }
  })

  it('finds the folders a running process names in its environment, where the platform shows them', async () => {
    const printed = '/usr/bin/zcode app-server --stdio HOME=/Users/a ZCODE_DATA_BASE_DIR=/s/c1/launch/s1 PATH=/bin\n/bin/zsh -l TERM=xterm\n'
    expect(await foldersInUse(['/s/c1/launch/s1', '/s/c1/launch/s2'], 'darwin', async () => printed)).toEqual(new Set(['/s/c1/launch/s1']))
    expect(await foldersInUse(['/s/c1/launch/s1'], 'darwin', async () => { throw new Error('no ps') })).toBeNull()
    expect(await foldersInUse(['/s/c1/launch/s1'], 'win32')).toBeNull()
    expect(await foldersInUse([], 'win32')).toEqual(new Set())
  })
})
