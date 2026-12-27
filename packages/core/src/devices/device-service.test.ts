import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Device, DeviceAction, DevicesStatus } from '@antumi/protocol'
import type { Rejection } from '../rejection'
import { deviceEnvironment, markedVariables } from './device-environment'
import type { CoreToDeviceHost, DeviceHostRequest, DeviceHostToCore } from './device-ipc'
import { DeviceService } from './device-service'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const device: Device = { id: 'android:a', platform: 'android', name: 'A', osVersion: '16', state: 'booted', startedHere: true, conversationId: null }
const reason = (error: unknown) => (error as Rejection).reason

describe('phone emulators in core', () => {
  const dirs: string[] = []
  const services: DeviceService[] = []
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.stop()))
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  })

  function setup(options: { idleMs?: number; dir?: string } = {}) {
    const dir = options.dir ?? path.join(mkdtempSync(path.join(os.tmpdir(), 'antumi-devices-')), 'devices')
    dirs.push(path.dirname(dir))
    const told: DevicesStatus[] = []
    const hosts: { starts: CoreToDeviceHost[]; asked: DeviceHostRequest[]; say(message: DeviceHostToCore): void; die(): void; stopped: boolean }[] = []
    const answers = { refuse: null as string | null, silent: false }
    const service = new DeviceService({
      dir, idleMs: options.idleMs, changed: (status) => told.push(status),
      launch: (say, die) => {
        const host = { starts: [] as CoreToDeviceHost[], asked: [] as DeviceHostRequest[], say, die, stopped: false }
        hosts.push(host)
        return {
          send: (message) => {
            if (message.type === 'start') {
              host.starts.push(message)
              return
            }
            const { requestId, request } = message
            host.asked.push(request)
            if (answers.silent) return
            queueMicrotask(() => say(answers.refuse
              ? { type: 'refused', requestId, reason: answers.refuse, message: 'no' }
              : { type: 'answer', requestId, answer: request.type === 'open' ? { stream: { url: 'ws://x' } } : request.type === 'act' ? { acted: { device, text: 'ok' } } : {} }))
          },
          stop: async () => { host.stopped = true }
        }
      }
    })
    services.push(service)
    const state = (busy = false) => hosts.at(-1)!.say({ type: 'state', state: { platforms: [], devices: [device], busy } })
    const act = (conversationId: string, action: DeviceAction) => service.act(conversationId, 'android:a', action)
    return { service, dir, told, hosts, answers, state, act }
  }

  it('starts nothing while off, nor by being there', async () => {
    const { service, hosts, dir, act } = setup()
    expect(service.status()).toEqual({ enabled: false, settings: { opening: 'last', androidClipboard: false, androidSdk: null, devecoStudio: null }, platforms: [], devices: [], lastDeviceId: null })
    expect(await service.open('android:a').catch(reason)).toBe('devices-off')
    expect(await act(A, { type: 'open' }).catch(reason)).toBe('devices-off')
    expect(existsSync(dir)).toBe(false)
    await service.setEnabled(true)
    expect(hosts).toHaveLength(1)
    const later = setup({ dir })
    expect(later.hosts).toHaveLength(0)
    expect(later.service.status().enabled).toBe(true)
    expect(later.hosts).toHaveLength(1)
  })

  it('tells the clients of a change once, and of nothing when nothing changed', async () => {
    const { service, told, state } = setup()
    await service.setEnabled(true)
    state()
    state()
    await expect.poll(() => told.length).toBe(1)
    expect(told[0]?.devices).toEqual([device])
    state()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(told).toHaveLength(1)
  })

  it('keeps its settings, and hands them on', async () => {
    const { service, dir, hosts } = setup()
    await service.setEnabled(true)
    await service.setSettings({ androidClipboard: true, androidSdk: '/sdk' })
    expect(hosts[0]?.asked.at(-1)).toMatchObject({ type: 'settings', settings: { androidClipboard: true, androidSdk: '/sdk' } })
    await service.open('android:a')
    await service.stop()
    expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8'))).toMatchObject({ enabled: true, androidClipboard: true, lastDeviceId: 'android:a' })
  })

  it('is off, and keeps the file, when its settings cannot be read', async () => {
    const { service, dir } = setup()
    await service.setEnabled(true)
    await service.stop()
    writeFileSync(path.join(dir, 'settings.json'), '{')
    const later = setup({ dir })
    expect(later.service.status().enabled).toBe(false)
    await later.service.setEnabled(true)
    expect(readFileSync(path.join(dir, 'settings.json.unreadable'), 'utf8')).toBe('{')
  })

  it('gives one conversation an emulator until it is done with it', async () => {
    const { service, act, hosts, state } = setup()
    await service.setEnabled(true)
    state()
    expect((await act(A, { type: 'open' })).device.conversationId).toBe(A)
    expect(service.status().devices[0]?.conversationId).toBe(A)
    expect(await act(B, { type: 'snapshot' }).catch(reason)).toBe('device-in-use')
    expect(await act(B, { type: 'close' }).catch(reason)).toBe('device-in-use')
    expect((await act(A, { type: 'close' })).device.conversationId).toBeNull()
    await act(B, { type: 'open' })
    service.conversationEnded(A)
    expect(service.status().devices[0]?.conversationId).toBe(B)
    service.conversationEnded(B)
    expect(service.status().devices[0]?.conversationId).toBeNull()
    await expect.poll(() => hosts[0]?.asked.filter(({ type }) => type === 'release').length).toBe(1)
  })

  it('does not keep for a conversation what it never got to use', async () => {
    const { service, act, answers } = setup()
    await service.setEnabled(true)
    answers.refuse = 'device-not-found'
    expect(await act(A, { type: 'open' }).catch(reason)).toBe('device-not-found')
    answers.refuse = null
    await act(B, { type: 'open' })
    // One it has is kept through a refusal.
    answers.refuse = 'device-user-driving'
    expect(await act(B, { type: 'press', button: 'home' }).catch(reason)).toBe('device-user-driving')
    answers.refuse = null
    expect(await act(A, { type: 'open' }).catch(reason)).toBe('device-in-use')
  })

  it('takes an emulator back from an agent that left it, then stops the process nobody uses', async () => {
    const { service, act, hosts, state } = setup({ idleMs: 40 })
    await service.setEnabled(true)
    state(true)
    await act(A, { type: 'open' })
    await expect.poll(() => hosts[0]?.asked.at(-1)?.type).toBe('release')
    await new Promise((resolve) => setTimeout(resolve, 100))
    // Someone still watches.
    expect(hosts[0]?.stopped).toBe(false)
    state(false)
    await expect.poll(() => hosts[0]?.stopped).toBe(true)
    // What it found is still shown, and asking starts another, which is told what was started here.
    expect(service.status().devices).toHaveLength(1)
    expect(hosts[1]?.starts).toMatchObject([{ startedHere: ['android:a'] }])
  })

  it('refuses what was asked of a process that died, and starts another when asked again', async () => {
    const { service, hosts, answers, state } = setup()
    await service.setEnabled(true)
    state()
    answers.silent = true
    const opening = service.open('android:a').catch(reason)
    await expect.poll(() => hosts[0]?.asked.length).toBe(1)
    hosts[0]!.die()
    expect(await opening).toBe('device-failed')
    expect(hosts).toHaveLength(1)
    answers.silent = false
    await service.open('android:a')
    expect(hosts).toHaveLength(2)
  })

  it('says so when the process cannot start at all', async () => {
    const { service, hosts, told } = setup()
    await service.setEnabled(true)
    hosts[0]!.die()
    await expect.poll(() => told.at(-1)?.platforms[0]?.state).toBe('error')
  })

  it('stops the process when turned off, and leaves the emulators to it', async () => {
    const { service, hosts, act, state } = setup()
    await service.setEnabled(true)
    state()
    await act(A, { type: 'open' })
    const status = await service.setEnabled(false)
    expect(status).toMatchObject({ enabled: false, devices: [], platforms: [] })
    expect(hosts[0]?.stopped).toBe(true)
    expect(hosts[0]?.asked.map(({ type }) => type)).not.toContain('shutdown')
    expect(hosts).toHaveLength(1)
  })
})

describe('the device process\' environment', () => {
  it('takes the SDK\'s folder from the login shell when core was not given it', async () => {
    const output = 'welcome\n__ANTUMI_DEVICES__/sdk\n\n\n\n\n/Xcode.app__ANTUMI_DEVICES__\n'
    expect(markedVariables(output)).toEqual({ ANDROID_HOME: '/sdk', DEVELOPER_DIR: '/Xcode.app' })
    expect(await deviceEnvironment({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1' }, 'darwin', async () => output)).toEqual({ PATH: '/bin', ANDROID_HOME: '/sdk', DEVELOPER_DIR: '/Xcode.app' })
    expect(markedVariables('nothing')).toEqual({})
  })

  it('asks no shell when it need not', async () => {
    const run = async () => { throw new Error('asked') }
    expect(await deviceEnvironment({ ANDROID_HOME: '/mine' }, 'linux', run)).toEqual({ ANDROID_HOME: '/mine' })
    expect(await deviceEnvironment({}, 'win32', run)).toEqual({})
  })
})
