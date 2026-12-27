import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pluginZip } from '../plugin-fixtures'
import { agentSocket, chooseAgent, compareVersions, startAgent, unpackAgents } from './harmony-agent'
import { Hdc, HdcDevice } from './harmony-hdc'

const ENTRIES = ['uitest_agent_1.1.12.so', 'uitest_agent_1.1.3.so', 'uitest_agent_1.2.3.so', 'uitest_agent_x86_1.1.12.so']

describe('the test service\'s agent', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))
  const setup = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-agent-'))
    dirs.push(dir)
    const jar = path.join(dir, 'hosScrcpy-1.0.20-beta.jar')
    writeFileSync(jar, pluginZip(Object.fromEntries([...ENTRIES, 'com/huawei/a.class', 'libscrcpy/x.so'].map((name) => [name, `the ${name}`]))))
    return { dir, jar }
  }

  it('is the one for the emulator\'s processor and system', () => {
    expect(chooseAgent(ENTRIES, { x86: false, uitest: '7.0.0.1' })).toEqual({ entry: 'uitest_agent_1.2.3.so', version: '1.2.3' })
    expect(chooseAgent(ENTRIES, { x86: false, uitest: '6.0.2.1' })?.version).toBe('1.1.12')
    expect(chooseAgent(ENTRIES, { x86: true, uitest: '7.0.0.1' })?.entry).toBe('uitest_agent_x86_1.1.12.so')
    expect(chooseAgent([], { x86: false, uitest: '7.0.0.1' })).toBeNull()
    expect(compareVersions('1.10', '1.9.9')).toBeGreaterThan(0)
    expect(agentSocket({ entry: '', version: '1.2.3' })).toBe('localabstract:uitest_socket')
    expect(agentSocket({ entry: '', version: '1.1.12' })).toBe('tcp:8012')
  })

  it('comes out of the user\'s DevEco Studio once, and again when that has changed', async () => {
    const { dir, jar } = setup()
    const first = await unpackAgents(jar, dir)
    expect(first.entries.sort()).toEqual(ENTRIES)
    expect(readFileSync(path.join(first.folder, 'uitest_agent_1.2.3.so'), 'utf8')).toBe('the uitest_agent_1.2.3.so')
    expect((await unpackAgents(jar, dir)).folder).toBe(first.folder)
    utimesSync(jar, 1, 1)
    const second = await unpackAgents(jar, dir)
    expect(second.folder).not.toBe(first.folder)
    expect(readdirSync(path.dirname(second.folder))).toEqual([path.basename(second.folder)])
    writeFileSync(jar, 'not a zip')
    await expect(unpackAgents(jar, dir)).rejects.toThrow()
  })

  it('is sent only where it is not there yet, and a service with another is started over', async () => {
    const { dir, jar } = setup()
    const asked: string[] = []
    let there = ''
    class FakeDevice extends HdcDevice {
      override async run(args: readonly string[]): Promise<string> {
        asked.push(args.join(' '))
        return args[1]?.startsWith('uitest --version') ? `7.0.0.1\naarch64\n${there}  /data/local/tmp/agent.so\n` : ''
      }
    }
    const device = new FakeDevice(new Hdc('hdc', {}), '127.0.0.1:5555')
    expect(await startAgent(device, jar, dir)).toBe('localabstract:uitest_socket')
    expect(asked.map((command) => command.split(' ')[0])).toEqual(['shell', 'file', 'shell', 'shell'])
    expect(asked[2]).toContain('kill -9')
    expect(asked[3]).toBe('shell uitest start-daemon singleness &')
    const { createHash } = await import('node:crypto')
    there = createHash('sha256').update('the uitest_agent_1.2.3.so').digest('hex')
    asked.length = 0
    await startAgent(device, jar, dir)
    expect(asked).toHaveLength(2)
  })
})
