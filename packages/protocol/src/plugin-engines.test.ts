import { describe, expect, it } from 'vitest'
import { PluginManifest } from './plugin'
import { PLUGIN_ENGINE_FLOORS, unmetEngineFloor } from './plugin-engines'

const setting = (extra: Record<string, unknown>) => ({ key: 'server', type: 'url', label: 'Server', required: false, ...extra })
const token = { key: 'token', type: 'secret', label: 'Token', required: true, requiredUnless: 'server' }
const quota = { quotas: [{ id: 'plan', title: 'Plan' }] }
const checkins = [{ id: 'daily', target: { quota: 'plan' }, timeZone: 'UTC' }]
const problems = (antumi: string, contributes: Record<string, unknown>) => {
  const result = PluginManifest.safeParse({ id: 'demo.plugin', version: '1.0.0', engines: { antumi }, entry: { runtime: 'node', main: 'main.mjs' }, contributes, access: { antumi: [{ scope: 'conversations:content' }, { scope: 'conversations:send' }] } })
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}

describe('what a plugin declares only from a certain Antumi on', () => {
  it.each([
    ['a memory store', { memory: { label: 'Mem0' } }],
    ['bindsCredential', { ...quota, settings: [setting({ bindsCredential: true })] }],
    ['bindsCredential', { ...quota, settings: [setting({ bindsCredential: false })] }],
    ['requiredUnless', { ...quota, settings: [setting({}), token] }]
  ])('needs every range to start there: %s', (name, contributes) => {
    for (const range of ['>=0.23.4-beta.4', '>=0.23.4-beta.4 <1.0.0', '>=0.23.4', '>=0.23.4-beta.4 <0.24.0 || >=0.25.0']) expect([range, problems(range, contributes)]).toEqual([range, []])
    for (const range of ['*', '>=0.23.4-beta.3', '^0.23.4', '>=0.24.0 || >=0.23.4-beta.3', '<1.0.0']) expect([range, problems(range, contributes)]).toEqual([range, [expect.stringMatching(new RegExp(`^engines\\.antumi: .*${name}.*>=0\\.23\\.4-beta\\.4`))]])
  })

  it('leaves other declarations to any range', () => {
    expect(problems('*', { ...quota, settings: [setting({}), { ...token, requiredUnless: undefined }] })).toEqual([])
    expect(unmetEngineFloor(undefined, '*')).toBeNull()
  })

  it('names the highest one first, so that meeting it meets the others', () => {
    const earlier = { ...quota, checkins, memory: { label: 'Mem0' }, settings: [setting({ bindsCredential: true }), token] }
    const all = { ...earlier, views: [{ id: 'review', slot: 'panel', title: 'Review', render: 'declarative', when: { source: {} } }] }
    const foldered = { ...all, settings: [...all.settings, { key: 'library', type: 'text', label: 'Library', required: true, folder: true }] }
    const latest = { ...foldered, background: { label: 'Inbox' }, beforeTool: { label: 'Guard', match: { kinds: ['command'] }, members: true }, pages: [{ id: 'todo', label: 'Todo', entry: 'page/index.html', afterInbox: true }] }
    expect(PLUGIN_ENGINE_FLOORS.every(({ declared }) => declared(latest))).toBe(true)
    expect(unmetEngineFloor(latest, '>=0.26.0')?.id).toBe('background')
    expect(unmetEngineFloor(latest, '>=0.27.0')).toBeNull()
    // A guard that says members, even false, is held to it; one that does not is held to nothing.
    for (const members of [true, false]) {
      expect(unmetEngineFloor({ beforeTool: { label: 'Guard', match: { kinds: ['command'] }, members } }, '>=0.26.0')?.id).toBe('beforeToolMembers')
      expect(unmetEngineFloor({ beforeTool: { label: 'Guard', match: { kinds: ['command'] }, members } }, '>=0.27.0')).toBeNull()
    }
    expect(unmetEngineFloor({ beforeTool: { label: 'Guard', match: { kinds: ['command'] } } }, '*')).toBeNull()
    expect(unmetEngineFloor(foldered, '>=0.25.0')?.id).toBe('folder')
    expect(unmetEngineFloor(foldered, '>=0.26.0')).toBeNull()
    expect(unmetEngineFloor(all, '*')?.id).toBe('panelWhen')
    expect(unmetEngineFloor(all, '>=0.23.4-beta.4')?.id).toBe('panelWhen')
    expect(unmetEngineFloor(all, '>=0.23.5-beta.1')).toBeNull()
    // A panel that says no when is held to nothing.
    expect(unmetEngineFloor({ views: [{ id: 'review', slot: 'panel', title: 'Review', render: 'declarative' }] }, '*')).toBeNull()
    expect(unmetEngineFloor(earlier, '*')?.id).toBe('memory')
    expect(unmetEngineFloor(earlier, '>=0.23.4-beta.3')?.id).toBe('memory')
    expect(unmetEngineFloor(earlier, '>=0.23.4-beta.4')).toBeNull()
    expect(unmetEngineFloor({ ...quota, checkins }, '*')?.id).toBe('checkins')
  })

  it('asks for the interface that places a page after the inbox, even when the flag is false', () => {
    const pages = [{ id: 'todo', label: 'Todo', entry: 'page/index.html', afterInbox: true }]
    const plain = [{ id: 'todo', label: 'Todo', entry: 'page/index.html' }]
    for (const afterInbox of [true, false]) {
      expect(problems('*', { pages: [{ ...pages[0], afterInbox }] })).toEqual([expect.stringMatching(/^engines\.antumi: .*afterInbox.*>=0\.27\.0/)])
      expect(problems('>=0.27.0 <1.0.0', { pages: [{ ...pages[0], afterInbox }] })).toEqual([])
    }
    expect(unmetEngineFloor({ pages }, '>=0.26.0')?.id).toBe('afterInbox')
    expect(unmetEngineFloor({ pages }, '>=0.27.0')).toBeNull()
    expect(unmetEngineFloor({ pages: plain }, '*')).toBeNull()
  })
})
