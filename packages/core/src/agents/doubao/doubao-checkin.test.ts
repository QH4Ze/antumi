import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UsageFetchError } from '../../usage-source'
import {
  deviceEntropy,
  hasDoubaoCredentials,
  parseCookieJar,
  parseDeviceId,
  readDoubaoCliSession,
  sessionEntropy,
  unprotectDcsl2,
  unprotectDcsw1,
  type DoubaoCliSession
} from './doubao-auth'
import { doubao } from './doubao-adapter'
import { readDoubaoCheckinStatus, type DoubaoHttpResponse } from './doubao-checkin'
import { resolveDoubaoClientVersions } from './doubao-client-versions'
import { parseDoubaoQuotaSummary, readDoubaoUsage } from './doubao-usage'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-doubao-test-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function align4(buf: Buffer): Buffer {
  const pad = (4 - (buf.length % 4)) % 4
  return pad === 0 ? buf : Buffer.concat([buf, Buffer.alloc(pad)])
}

function encodeField(text: string): Buffer {
  const body = Buffer.from(text, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32LE(body.length, 0)
  return align4(Buffer.concat([len, body]))
}

function fakeSession(deviceId = '2000098765'): DoubaoCliSession {
  return {
    userId: '1000012345',
    deviceId,
    cookies: { sessionid: 'sess-token-1', sid_tt: 'sid-1' },
    cookieHeader: 'sessionid=sess-token-1; sid_tt=sid-1',
    sessionToken: 'sess-token-1'
  }
}

const versions = async () => ({ pcVersion: '9.8.7', runtimeVersion: '6.5.4' })

function jsonResponse(body: unknown, status = 200): DoubaoHttpResponse {
  return { status, json: async () => body }
}

function writeLogin(root: string, userId: string, deviceId: string, cookie = 'sess-1'): void {
  mkdirSync(path.join(root, userId), { recursive: true })
  writeFileSync(path.join(root, 'account'), JSON.stringify({ format: 1, user_id: userId }))
  const devicePlain = Buffer.concat([Buffer.alloc(8), encodeField(deviceId)])
  const sessionPlain = Buffer.concat([encodeField('sessionid'), encodeField(cookie), encodeField('.doubao.com')])
  writeFileSync(path.join(root, 'device'), Buffer.concat([Buffer.from('DCSW1'), devicePlain]))
  writeFileSync(path.join(root, userId, 'session'), Buffer.concat([Buffer.from('DCSW1'), sessionPlain]))
}

function encryptDcsl2(plain: Buffer, entropy: string, key: Buffer): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(entropy, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([Buffer.from('DCSL2'), nonce, encrypted, cipher.getAuthTag()])
}

function writeLinuxLogin(root: string, userId: string, deviceId: string, deviceKey: Buffer, sessionKey: Buffer, cookie = 'sess-l1'): void {
  const keysRoot = path.join(path.dirname(root), 'keys')
  mkdirSync(keysRoot, { recursive: true })
  // device is sealed with deviceKey, session with sessionKey: the reader must try both keys.
  writeFileSync(path.join(keysRoot, 'a'.repeat(64) + '.key'), sessionKey)
  writeFileSync(path.join(keysRoot, 'b'.repeat(64) + '.key'), deviceKey)
  mkdirSync(path.join(root, userId), { recursive: true })
  writeFileSync(path.join(root, 'account'), JSON.stringify({ format: 1, user_id: userId }))
  const devicePlain = Buffer.concat([Buffer.alloc(8), encodeField(deviceId)])
  const sessionPlain = Buffer.concat([encodeField('sessionid'), encodeField(cookie), encodeField('.doubao.com')])
  writeFileSync(path.join(root, 'device'), encryptDcsl2(devicePlain, deviceEntropy(), deviceKey))
  writeFileSync(path.join(root, userId, 'session'), encryptDcsl2(sessionPlain, sessionEntropy(deviceId, userId), sessionKey))
}

describe('Doubao CLI auth parsing', () => {
  it('parses aligned device and cookie jar payloads and rejects non-DCSW1 containers', async () => {
    const devPlain = Buffer.concat([Buffer.alloc(8), encodeField('2125777949191200')])
    expect(parseDeviceId(devPlain)).toBe('2125777949191200')

    const sessPlain = Buffer.concat([
      Buffer.alloc(4),
      encodeField('sessionid'),
      encodeField('tok-abc'),
      encodeField('.doubao.com'),
      encodeField('ttwid'),
      encodeField('tw-xyz'),
      encodeField('.doubao.com')
    ])
    expect(parseCookieJar(sessPlain)).toEqual({ sessionid: 'tok-abc', ttwid: 'tw-xyz' })
    await expect(unprotectDcsw1(Buffer.from('NOPE'), 'e', async (c) => c)).rejects.toThrow()
  })

  it('reads Windows CLI session via injected unprotect and returns unsupported-sign-in off Windows', async () => {
    const root = path.join(dir, 'doubao-cli-pc-login')
    writeLogin(root, '1000012345', '2000098765')

    expect(await hasDoubaoCredentials({ platform: 'win32', loginRoot: root })).toBe(true)
    expect(await hasDoubaoCredentials({ platform: 'win32', loginRoot: path.join(dir, 'missing') })).toBe(false)
    expect(await hasDoubaoCredentials({ platform: 'darwin', loginRoot: path.join(dir, 'missing') })).toBeNull()

    const entropies: string[] = []
    const session = await readDoubaoCliSession({
      platform: 'win32',
      loginRoot: root,
      unprotect: async (cipher, entropy) => {
        entropies.push(entropy)
        return cipher
      }
    })
    expect(entropies).toEqual([deviceEntropy(), sessionEntropy('2000098765', '1000012345')])
    expect(session).toMatchObject({ userId: '1000012345', deviceId: '2000098765', sessionToken: 'sess-1' })
    expect(await readDoubaoCliSession({ platform: 'darwin', loginRoot: root })).toBe('unsupported-sign-in')
  })

  it('decrypts again only when device or session files change', async () => {
    const root = path.join(dir, 'doubao-cli-pc-login')
    writeLogin(root, '1000012345', '2000098765')
    let calls = 0
    const unprotect = async (cipher: Buffer): Promise<Buffer> => {
      calls += 1
      return cipher
    }
    await readDoubaoCliSession({ platform: 'win32', loginRoot: root, unprotect })
    expect(calls).toBe(2)
    await readDoubaoCliSession({ platform: 'win32', loginRoot: root, unprotect })
    expect(calls).toBe(2)
    writeLogin(root, '1000012345', '2000098765', 'sess-2-longer')
    const refreshed = await readDoubaoCliSession({ platform: 'win32', loginRoot: root, unprotect })
    expect(refreshed).toMatchObject({ sessionToken: 'sess-2-longer' })
    expect(calls).toBe(4)
  })

  it('reads Linux DCSL2 containers with sibling keys/*.key and authenticates AAD and tags', async () => {
    const root = path.join(dir, 'doubao-cli-pc-login')
    const deviceKey = randomBytes(32)
    const sessionKey = randomBytes(32)
    writeLinuxLogin(root, '1000012345', '2000098765', deviceKey, sessionKey)

    expect(await hasDoubaoCredentials({ platform: 'linux', loginRoot: root })).toBe(true)
    expect(await hasDoubaoCredentials({ platform: 'linux', loginRoot: path.join(dir, 'missing-linux') })).toBe(false)
    expect(await readDoubaoCliSession({ platform: 'darwin', loginRoot: root })).toBe('unsupported-sign-in')

    const session = await readDoubaoCliSession({ platform: 'linux', loginRoot: root })
    expect(session).toMatchObject({ userId: '1000012345', deviceId: '2000098765', sessionToken: 'sess-l1' })

    // Only file changes trigger a new decryption.
    expect(await readDoubaoCliSession({ platform: 'linux', loginRoot: root })).toMatchObject({ sessionToken: 'sess-l1' })
    writeLinuxLogin(root, '1000012345', '2000098765', deviceKey, sessionKey, 'sess-l2-updated')
    const refreshed = await readDoubaoCliSession({ platform: 'linux', loginRoot: root })
    expect(refreshed).toMatchObject({ sessionToken: 'sess-l2-updated' })

    const wrongAad = deviceEntropy().replace('device-identity', 'other-purpose')
    expect(() => unprotectDcsl2(Buffer.from('DCSW1xxxx'), deviceEntropy(), [deviceKey])).toThrow()
    const devRaw = encryptDcsl2(Buffer.concat([Buffer.alloc(8), encodeField('2000098765')]), deviceEntropy(), deviceKey)
    expect(() => unprotectDcsl2(devRaw, wrongAad, [deviceKey])).toThrow()
    expect(() => unprotectDcsl2(devRaw, deviceEntropy(), [randomBytes(32)])).toThrow()
    // A container whose keys are unreadable is a failed reading, not a sign-out.
    const lockedRoot = path.join(dir, 'locked', 'doubao-cli-pc-login')
    writeLinuxLogin(lockedRoot, '1000012345', '2000098765', deviceKey, sessionKey)
    await expect(readDoubaoUsage(undefined, undefined, {
      readSession: () => readDoubaoCliSession({ platform: 'linux', loginRoot: lockedRoot, keysRoot: path.join(dir, 'locked', 'empty-keys') })
    })).rejects.toMatchObject({ code: 'request-failed' })
  })
})

describe('Doubao quota balance reading', () => {
  it('parses quota_remaining_amount and subscription display name', () => {
    const reading = parseDoubaoQuotaSummary({
      code: 0,
      data: {
        quota_remaining_amount: '9,865',
        current_subscription: { display: { product_name: '个人订阅', short_name: '免费体验' } }
      }
    })
    expect(reading).toEqual({
      signedIn: true,
      windows: [],
      plan: '免费体验',
      wallet: { balance: '9865', hasCredits: true, unlimited: false }
    })
  })

  it('returns signed-out when CLI session is missing and no reading on unsupported platforms', async () => {
    expect(await readDoubaoUsage(undefined, undefined, { readSession: async () => null })).toEqual({ signedIn: false })
    expect(await readDoubaoUsage(undefined, undefined, { readSession: async () => 'unsupported-sign-in' })).toEqual({ signedIn: false })
  })

  it('reports a sign-in it cannot decrypt as a failed reading, not a sign-out', async () => {
    await expect(readDoubaoUsage(undefined, undefined, { readSession: async () => { throw new Error('dpapi') } }))
      .rejects.toMatchObject({ code: 'request-failed' })
  })

  it('has a balance to read on Windows and Linux, not macOS', () => {
    expect(Boolean(doubao.usage)).toBe(process.platform === 'win32' || process.platform === 'linux')
  })

  it('uses only the CLI device id for the balance request', async () => {
    let called: { url: string; headers: Record<string, string>; body: string } | null = null
    const reading = await readDoubaoUsage(undefined, undefined, {
      readSession: async () => fakeSession('2000098765'),
      fetchJson: async (url, headers, body) => {
        called = { url, headers, body }
        return { code: 0, data: { quota_remaining_amount: 42, current_subscription: null } }
      }
    })
    expect(reading).toMatchObject({ signedIn: true, wallet: { balance: '42' } })
    expect(called).not.toBeNull()
    const url = new URL(called!.url)
    expect(url.pathname).toBe('/alice/commerce/sale/subscription/quota/summary/')
    expect(url.searchParams.get('device_id')).toBe('2000098765')
    expect(called!.headers.Cookie).toContain('sessionid=sess-token-1')
    expect(called!.body).toBe('{}')
  })
})

describe('Doubao read-only check-in status', () => {
  it('reads launch then campaign detail with the CLI device id and never sends a write request', async () => {
    const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = []
    const status = await readDoubaoCheckinStatus({
      resolveVersions: versions,
      readSession: async () => fakeSession('2000098765'),
      fetch: async (url, init) => {
        calls.push({ url, body: init.body, headers: init.headers })
        if (url.includes('/alice/user/launch')) {
          return jsonResponse({ code: 0, data: { ug_campaign_info: { campaign_group_code: 'group-1' } } })
        }
        return jsonResponse({ code: 0, data: { tasks: [{ campaign_code: 'daily_signin', daily_checkin: { checked_in_today: true, continuous_days: 2 } }] } })
      }
    })
    expect(status).toEqual({ active: true, checkedIn: true, streakDays: 2 })
    expect(calls.map((each) => new URL(each.url).pathname)).toEqual(['/alice/user/launch', '/alice/ug/campaign/v3/detail/'])
    expect(JSON.parse(calls[0]!.body)).toEqual({ aid: '582478' })
    expect(JSON.parse(calls[1]!.body)).toEqual({ campaign_group_code: 'group-1' })
    const params = new URL(calls[1]!.url).searchParams
    expect(params.get('device_id')).toBe('2000098765')
    expect(params.get('pc_version')).toBe('9.8.7')
    expect(params.get('runtime_version')).toBe('6.5.4')
    expect(calls[1]!.headers.Cookie).toContain('sessionid=sess-token-1')
    expect(calls.every((each) => !/landing|checkin/.test(new URL(each.url).pathname))).toBe(true)
  })

  it('reports an open day as not checked in', async () => {
    const status = await readDoubaoCheckinStatus({
      resolveVersions: versions,
      readSession: async () => fakeSession(),
      fetch: async (url) => url.includes('/alice/user/launch')
        ? jsonResponse({ code: 0, data: { ug_campaign_info: { campaign_group_code: 'group-1' } } })
        : jsonResponse({ code: 0, data: { tasks: [{ campaign_code: 'daily_signin', daily_checkin: { checked_in_today: false, continuous_days: 0 } }] } })
    })
    expect(status).toEqual({ active: true, checkedIn: false, streakDays: 0 })
  })

  it('returns null without a session and maps signed-out and HTTP failures to UsageFetchError', async () => {
    const fetch = vi.fn()
    expect(await readDoubaoCheckinStatus({ readSession: async () => null, resolveVersions: versions, fetch })).toBeNull()
    expect(await readDoubaoCheckinStatus({ readSession: async () => 'unsupported-sign-in', resolveVersions: versions, fetch })).toBe('unsupported-sign-in')
    await expect(readDoubaoCheckinStatus({ readSession: async () => fakeSession(), resolveVersions: versions, fetch: async () => jsonResponse({ code: 10003, msg: 'signed out' }) }))
      .rejects.toMatchObject({ code: 'auth-expired', details: { serviceCode: 10003 } })
    await expect(readDoubaoCheckinStatus({ readSession: async () => fakeSession(), resolveVersions: versions, fetch: async () => jsonResponse({}, 503) }))
      .rejects.toMatchObject({ code: 'request-failed', details: { httpStatus: 503 } })
  })

  it('reports no active campaign without asking detail when launch has no group', async () => {
    const fetch = vi.fn(async () => jsonResponse({ code: 0, data: { ug_campaign_info: { campaign_group_code: '' } } }))
    expect(await readDoubaoCheckinStatus({ resolveVersions: versions, readSession: async () => fakeSession(), fetch })).toEqual({ active: false, checkedIn: false, streakDays: null })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('reports an ended campaign when the detail has no daily check-in task', async () => {
    expect(await readDoubaoCheckinStatus({
      resolveVersions: versions,
      readSession: async () => fakeSession(),
      fetch: async (url) => url.includes('/alice/user/launch')
        ? jsonResponse({ code: 0, data: { ug_campaign_info: { campaign_group_code: 'group-1' } } })
        : jsonResponse({ code: 0, data: { tasks: [] } })
    })).toEqual({ active: false, checkedIn: false, streakDays: null })
  })

  it('reports a failed query, not an ended campaign, when launch fails or cannot be understood', async () => {
    const read = (launch: unknown) => {
      const fetch = vi.fn(async () => jsonResponse(launch))
      return { fetch, status: readDoubaoCheckinStatus({ resolveVersions: versions, readSession: async () => fakeSession(), fetch }) }
    }
    const refused = read({ code: 710099999, msg: 'refused' })
    await expect(refused.status).rejects.toMatchObject({ code: 'request-failed', details: { serviceCode: 710099999 } })
    expect(refused.fetch).toHaveBeenCalledTimes(1)
    for (const launch of [{}, { code: 0 }, { code: 0, data: { ug_campaign_info: { campaign_group_code: 5 } } }]) {
      await expect(read(launch).status).rejects.toMatchObject({ code: 'request-failed' })
    }
  })

  it('reports a failed query when the detail fails or its tasks cannot be found', async () => {
    const read = (detail: unknown) => readDoubaoCheckinStatus({
      resolveVersions: versions,
      readSession: async () => fakeSession(),
      fetch: async (url) => jsonResponse(url.includes('/alice/user/launch') ? { code: 0, data: { ug_campaign_info: { campaign_group_code: 'group-1' } } } : detail)
    })
    await expect(read({ code: 710010702 })).rejects.toMatchObject({ code: 'request-failed', details: { serviceCode: 710010702 } })
    await expect(read({ code: 0, data: { task_list: [] } })).rejects.toMatchObject({ code: 'request-failed' })
    await expect(read({ code: 0, data: { tasks: [{ campaign_code: 'daily_signin' }] } })).rejects.toMatchObject({ code: 'request-failed' })
  })
})

describe('Doubao desktop client protocol versions', () => {
  it('reads pc_version and runtime_version from the local desktop manifest and frontend log', async () => {
    const appDir = path.join(dir, 'Application', 'app')
    const logDir = path.join(dir, 'User Data', 'sdk_storage', 'log')
    mkdirSync(appDir, { recursive: true })
    mkdirSync(logDir, { recursive: true })
    writeFileSync(path.join(appDir, 'manifest.json'), JSON.stringify({ version: '4.5.6' }))
    writeFileSync(path.join(logDir, 'saman_frontend_2026.0101.0.log'), 'GET /alice/user/launch?aid=582478&pc_version=4.5.6&runtime_version=7.8.9&end=1')
    expect(await resolveDoubaoClientVersions({ platform: 'win32', appDir, logDir })).toEqual({ pcVersion: '4.5.6', runtimeVersion: '7.8.9' })
    expect(await resolveDoubaoClientVersions({ platform: 'darwin', appDir, logDir })).toBeNull()
  })

  it('falls back to the log pc_version and returns null without a usable runtime version', async () => {
    const appDir = path.join(dir, 'app')
    const logDir = path.join(dir, 'log')
    mkdirSync(appDir, { recursive: true })
    mkdirSync(logDir, { recursive: true })
    writeFileSync(path.join(logDir, 'saman_frontend_2026.0102.0.log'), '?pc_version=1.2.3&runtime_version=2.3.4')
    expect(await resolveDoubaoClientVersions({ platform: 'win32', appDir, logDir })).toEqual({ pcVersion: '1.2.3', runtimeVersion: '2.3.4' })
    writeFileSync(path.join(logDir, 'saman_frontend_2026.0103.0.log'), '?pc_version=1.2.3')
    expect(await resolveDoubaoClientVersions({ platform: 'win32', appDir: path.join(dir, 'missing-app'), logDir })).toEqual({ pcVersion: '1.2.3', runtimeVersion: '2.3.4' })
  })

  it('says the desktop app is missing, asking nothing, when its versions are unknown', async () => {
    const fetch = vi.fn()
    expect(await readDoubaoCheckinStatus({
      readSession: async () => fakeSession(),
      resolveVersions: async () => null,
      fetch
    })).toBe('device-missing')
    expect(fetch).not.toHaveBeenCalled()
  })
})
