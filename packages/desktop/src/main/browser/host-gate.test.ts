import { describe, expect, it, vi } from 'vitest'
import type { CallbackResponse } from 'electron'
import { BROWSER_HOST_DECISION_WAIT_MS } from '@antumi/protocol'
import { gatedHost, HostGate, type GatedSession } from './host-gate'

describe('gatedHost', () => {
  it('names the host of a top-level navigation to a site outside local development', () => {
    expect(gatedHost({ url: 'https://example.com/a', resourceType: 'mainFrame' })).toBe('example.com')
    expect(gatedHost({ url: 'http://app.example.test:3000/', resourceType: 'mainFrame' })).toBeNull()
    expect(gatedHost({ url: 'http://localhost:5173/', resourceType: 'mainFrame' })).toBeNull()
  })

  it('lets subresources, frames and non-web schemes through', () => {
    expect(gatedHost({ url: 'https://cdn.example.com/x.js', resourceType: 'script' })).toBeNull()
    expect(gatedHost({ url: 'https://example.com/', resourceType: 'subFrame' })).toBeNull()
    expect(gatedHost({ url: 'data:text/html,hi', resourceType: 'mainFrame' })).toBeNull()
    expect(gatedHost({ url: 'about:blank', resourceType: 'mainFrame' })).toBeNull()
    expect(gatedHost({ url: 'not a url', resourceType: 'mainFrame' })).toBeNull()
  })
})

function fakeSession() {
  let listener: Parameters<GatedSession['webRequest']['onBeforeRequest']>[1] | null = null
  let installs = 0
  const session: GatedSession = {
    resolveHost: async () => ({ endpoints: [] }),
    webRequest: {
      onBeforeRequest(_filter, next) {
        installs++
        listener = next
      }
    }
  }
  const navigate = (url: string, webContentsId = 7, resourceType = 'mainFrame') => new Promise<CallbackResponse>((resolve) => {
    if (!listener) throw new Error('gate not installed')
    listener({ url, resourceType, webContentsId }, resolve)
  })
  return { session, navigate, installs: () => installs }
}

describe('HostGate', () => {
  it('gives up on a check nobody answers in time, and reports why the tab was stopped', async () => {
    vi.useFakeTimers()
    const asked: string[] = []
    const gate = new HostGate(() => null, (_host, check) => asked.push(check.checkId))
    const outcome = gate['check']('local', { checkId: 'c1', tabId: 't1', conversationId: 'conv', host: 'example.com', url: 'https://example.com/' })
    expect(asked).toEqual(['c1'])
    await vi.advanceTimersByTimeAsync(BROWSER_HOST_DECISION_WAIT_MS)
    expect(await outcome).toBe('awaiting-host')
    vi.useRealTimers()
  })

  it('resolves a check as core answers it, once', async () => {
    const gate = new HostGate(() => null, () => {})
    const outcome = gate['check']('local', { checkId: 'c2', tabId: 't1', conversationId: 'conv', host: 'example.com', url: 'https://example.com/' })
    gate.resolve('local', 'c2', false)
    gate.resolve('local', 'c2', true)
    expect(await outcome).toBe('denied')
    expect(gate.takeOutcome('t1')).toBe('done')
  })

  it('does not keep a popup\'s blocked navigation as the tab\'s outcome', async () => {
    const asked: string[] = []
    const gate = new HostGate((id) => (id === 42 ? { id: 't1', host: 'local', conversationId: 'conv', popup: true } : null), (_host, check) => asked.push(check.checkId))
    const fake = fakeSession()
    gate.install(fake.session)
    const denied = fake.navigate('https://example.com/', 42)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    gate.resolve('local', asked[0] ?? '', false)
    expect(await denied).toEqual({ cancel: true })
    expect(gate.takeOutcome('t1')).toBe('done')
  })

  it('holds a tab\'s navigation in the network stack until core answers, and cancels a denied one', async () => {
    const asked: string[] = []
    const gate = new HostGate((id) => (id === 7 ? { id: 't1', host: 'local', conversationId: 'conv' } : null), (_host, check) => asked.push(check.checkId))
    const fake = fakeSession()
    gate.install(fake.session)
    gate.install(fake.session)
    expect(fake.installs()).toBe(1)

    const allowed = fake.navigate('https://example.com/')
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    gate.resolve('local', asked[0] ?? '', true)
    expect(await allowed).toEqual({})

    const denied = fake.navigate('https://other.example/')
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    gate.resolve('local', asked[1] ?? '', false)
    expect(await denied).toEqual({ cancel: true })
    expect(gate.takeOutcome('t1')).toBe('denied')
  })

  it('stops a tab of another machine at anything but a page, in a frame and a popup too', async () => {
    const gate = new HostGate((id) => (id === 7 || id === 8 ? { id: 't1', host: 'ssh:a', conversationId: null, popup: id === 8 } : null), vi.fn())
    const fake = fakeSession()
    gate.install(fake.session, 'elsewhere')
    for (const url of ['file:///etc/hosts', 'chrome://version/', 'devtools://devtools/x', 'antumi-preview://local/etc/hosts']) {
      expect(await fake.navigate(url), url).toEqual({ cancel: true })
      expect(gate.takeOutcome('t1')).toBe('refused')
    }
    expect(await fake.navigate('file:///etc/hosts', 7, 'subFrame')).toEqual({ cancel: true })
    expect(await fake.navigate('file:///etc/hosts', 8)).toEqual({ cancel: true })
    expect(gate.takeOutcome('t1')).toBe('done')
    for (const url of ['data:text/html,hi', 'about:blank', 'http://localhost:3000/']) expect(await fake.navigate(url), url).toEqual({})
    // The tab's own developer tools, which are a page of its session.
    expect(await fake.navigate('devtools://devtools/x', 99)).toEqual({})
    expect(await fake.navigate('file:///etc/hosts', 99)).toEqual({ cancel: true })
  })

  it('holds a session to the reach of the machine that has it now', async () => {
    const gate = new HostGate(() => null, vi.fn())
    const fake = fakeSession()
    gate.install(fake.session)
    expect(await fake.navigate('file:///etc/hosts')).toEqual({})
    gate.install(fake.session, 'elsewhere')
    expect(await fake.navigate('file:///etc/hosts')).toEqual({ cancel: true })
    gate.install(fake.session)
    expect(await fake.navigate('file:///etc/hosts')).toEqual({})
  })

  it('lets through what is no tab\'s, or stays local, without asking', async () => {
    const ask = vi.fn()
    const gate = new HostGate((id) => (id === 7 ? { id: 't1', host: 'local', conversationId: null } : null), ask)
    const fake = fakeSession()
    gate.install(fake.session)
    expect(await fake.navigate('https://example.com/', 99)).toEqual({})
    expect(await fake.navigate('http://localhost:3000/')).toEqual({})
    expect(ask).not.toHaveBeenCalled()
  })

  it('refuses file://, data:, and other non-web schemes on local conversation tabs', async () => {
    const ask = vi.fn()
    const gate = new HostGate((id) => (id === 7 ? { id: 't1', host: 'local', conversationId: 'conv' } : null), ask)
    const fake = fakeSession()
    gate.install(fake.session, 'here')
    for (const url of ['file:///etc/passwd', 'data:text/html,hi', 'blob:https://example.com/1', 'chrome://settings']) {
      expect(await fake.navigate(url), url).toEqual({ cancel: true })
      expect(gate.takeOutcome('t1')).toBe('refused')
    }
    expect(await fake.navigate('about:blank')).toEqual({})
    expect(await fake.navigate('http://localhost:3000/')).toEqual({})
    expect(ask).not.toHaveBeenCalled()
  })
})
