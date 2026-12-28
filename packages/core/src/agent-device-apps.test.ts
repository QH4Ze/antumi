import { describe, expect, it, vi } from 'vitest'
import type { AgentKind, ChatDecision, DeviceAction, DeviceActionResult } from '@antumi/protocol'
import { AgentDeviceApps } from './agent-device-apps'
import { Rejection } from './rejection'

const result: DeviceActionResult = { device: { id: 'ios:1', platform: 'ios', name: 'iPhone', osVersion: null, state: 'booted', startedHere: true, conversationId: null }, text: '好了' }
const install: DeviceAction = { type: 'install', path: '/tmp/a.app' }
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup(agent: AgentKind, decide: () => Promise<ChatDecision>, waitMs = 20, lateMs?: number) {
  const act = vi.fn(async (_conversation: string, _id: string, _action: DeviceAction) => result)
  const ask = vi.fn((_conversation: string, _id: string, _title: string) => decide())
  const check = vi.fn((_conversation: string, _id: string) => {})
  return { act, ask, check, apps: new AgentDeviceApps(() => agent, check, act, ask, waitMs, lateMs) }
}

describe('AgentDeviceApps', () => {
  it('asks before an app is installed or started or a link opened, and for nothing on the screen', async () => {
    const { apps, act, ask } = setup('codex', async () => 'allow')
    for (const action of [install, { type: 'launch', app: 'com.a' }, { type: 'openUrl', url: 'https://a.example/\nx' }] as const) await apps.run('c', 'ios:1', action)
    expect(ask.mock.calls).toEqual([['c', 'ios:1', 'install · /tmp/a.app'], ['c', 'ios:1', 'launch · com.a'], ['c', 'ios:1', 'openUrl · https://a.example/ x']])
    for (const action of [{ type: 'open' }, { type: 'snapshot' }, { type: 'tap', ref: 'e1' }, { type: 'terminate', app: 'com.a' }] as const) await apps.run('c', 'ios:1', action)
    expect(ask).toHaveBeenCalledTimes(3)
    expect(act).toHaveBeenCalledTimes(7)
  })

  it('leaves an agent that asks for MCP tools itself to its own mode', async () => {
    const { apps, ask } = setup('claude', async () => 'deny')
    expect(await apps.run('c', 'ios:1', install)).toBe(result)
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks nothing about an emulator it could not use anyway', async () => {
    const { apps, act, ask, check } = setup('codex', async () => 'allow')
    check.mockImplementation(() => { throw new Rejection('device-in-use') })
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-in-use' })
    expect(ask).not.toHaveBeenCalled()
    expect(act).not.toHaveBeenCalled()
  })

  it('takes once as once, and the conversation\'s yes for that kind of action only', async () => {
    let decision: ChatDecision = 'allow'
    const { apps, ask } = setup('codex', async () => decision)
    await apps.run('c', 'ios:1', install)
    decision = 'allowForSession'
    await apps.run('c', 'ios:1', install)
    await apps.run('c', 'ios:1', { type: 'install', path: '/tmp/b.app' })
    expect(ask).toHaveBeenCalledTimes(2)
    await apps.run('c', 'ios:1', { type: 'launch', app: 'com.a' })
    await apps.run('other', 'ios:1', install)
    expect(ask).toHaveBeenCalledTimes(4)
  })

  it('does nothing on a no, or when the question is withdrawn', async () => {
    for (const decide of [async (): Promise<ChatDecision> => 'deny', async () => { throw new Error('gone') }]) {
      const { apps, act } = setup('codex', decide)
      await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-denied' })
      expect(act).not.toHaveBeenCalled()
    }
  })

  it('tells the agent to come back for a slow answer, asks once for it, and spends it on that action', async () => {
    let answer: (decision: ChatDecision) => void = () => {}
    const { apps, act, ask } = setup('codex', () => new Promise((resolve) => { answer = resolve }))
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    expect(ask).toHaveBeenCalledTimes(1)
    answer('allow')
    await settled()
    await expect(apps.run('c', 'ios:1', { type: 'install', path: '/tmp/b.app' })).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    expect(await apps.run('c', 'ios:1', install)).toBe(result)
    expect(act).toHaveBeenCalledTimes(1)
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('asks again after a question withdrawn while the agent was away', async () => {
    let withdraw: () => void = () => {}
    const { apps, ask } = setup('codex', () => new Promise((_resolve, reject) => { withdraw = () => reject(new Error('stopped')) }))
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    withdraw()
    await settled()
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('spends one yes on one of two tries that waited on it together', async () => {
    const answers: ((decision: ChatDecision) => void)[] = []
    const { apps, act, ask } = setup('codex', () => new Promise((resolve) => { answers.push(resolve) }), 50)
    const tries = Promise.allSettled([apps.run('c', 'ios:1', install), apps.run('c', 'ios:1', install)])
    await settled()
    answers[0]?.('allow')
    expect((await tries).map(({ status }) => status)).toEqual(['fulfilled', 'rejected'])
    expect(act).toHaveBeenCalledTimes(1)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('lets a late yes go after a while', async () => {
    let answer: (decision: ChatDecision) => void = () => {}
    const { apps, ask } = setup('codex', () => new Promise((resolve) => { answer = resolve }), 5, 5)
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    answer('allow')
    await new Promise((resolve) => setTimeout(resolve, 30))
    await expect(apps.run('c', 'ios:1', install)).rejects.toMatchObject({ reason: 'device-awaiting-user' })
    expect(ask).toHaveBeenCalledTimes(2)
  })
})
