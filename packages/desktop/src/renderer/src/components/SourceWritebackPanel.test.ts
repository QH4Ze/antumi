import { createElement } from 'react'
import type { StateCreator } from 'zustand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRpcClient, Task, type RpcConnection, type SourceWriteback } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { filledIn, SourceWritebackPanel } from './SourceWritebackPanel'
import { testCore, renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const source = { provider: 'github', instance: 'default', key: 'acme/app#7', name: 'GitHub', url: 'https://github.com/acme/app/issues/7' }
const task = Task.parse({ id: 'task', title: 'Task', details: '', repos: [], dependsOn: [], status: 'running', agent: 'claude', createdAt: 0, updatedAt: 0, source })
const target = { kind: 'task', id: 'task' } as const

beforeEach(() => {
  const rpc: RpcConnection = { ...createRpcClient(() => {}), features: ['source-writeback'], close: () => {}, closed: new Promise(() => {}) }
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  testCore.setState({ rpc, tasks: { task } })
})

describe('the summary line of the write-back block', () => {
  it('sets the outcome apart from the time with the same separator as the rest', () => {
    const view: SourceWriteback = { target, supported: true, comments: true, writes: [], report: { text: 'Need the staging URL.', updatedAt: Date.UTC(2026, 11, 2, 13, 24), outcome: 'needs_input' } }
    testCore.setState({ sourceWriteback: { 'task:task': view } })
    const html = renderToStaticMarkup(createElement(SourceWritebackPanel, { target }))
    expect(html).toMatch(/Agent 写的总结 · [^<]+<\/button><span class="muted"> · 需要信息<\/span>/)
  })
})

describe('a move that needs something filled in', () => {
  const inputs = [{ key: 'spent', type: 'number' as const, label: '本次消耗工时', translations: { en: { label: 'Hours spent' } } }]
  const write = { id: '6f1d3a0e-5d0c-4c1f-8f3a-2f2b8f0b6c11', target, provider: 'zentao', instance: 'default', key: 'task-1', kind: 'status', trigger: 'done', detail: '已完成', origin: null, state: 'failed', result: null, url: null, reason: '缺少「本次消耗工时」，请补填后重试', createdAt: 1, updatedAt: 1, inputs } as const
  const html = (state: 'failed' | 'skipped') => {
    testCore.setState({ sourceWriteback: { 'task:task': { target, supported: true, comments: false, report: null, writes: [{ ...write, inputs, state }] } } })
    return renderToStaticMarkup(createElement(SourceWritebackPanel, { target }))
  }

  it('is filled in and tried again on its record, while it still can be', () => {
    expect(html('failed')).toMatch(/<form class="source-writeback-fill"><label class="source-writeback-input"><span>本次消耗工时<\/span><input[^>]*type="number"[^>]*\/><\/label><button type="submit"[^>]*>重试<\/button><\/form>/)
    expect(html('skipped')).not.toContain('<form')
  })

  it('takes only numbers above zero', () => {
    expect(filledIn(inputs, { spent: '1.5' })).toEqual({ spent: 1.5 })
    for (const spent of ['', '0', '-1', 'x']) expect(filledIn(inputs, { spent })).toEqual({})
  })
})
