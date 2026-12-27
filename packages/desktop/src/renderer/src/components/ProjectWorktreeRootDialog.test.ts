import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { createRpcClient, type ChatSettings, type RpcConnection } from '@antumi/protocol'
import { ProjectWorktreeRootDialog } from './ProjectWorktreeRootDialog'
import { setLocale } from '../i18n'
import { testCore, renderToStaticMarkup } from '../test-host'
import { useWindow } from '../window-store'

// Read the live store instead of Zustand's fixed SSR hydration snapshot.
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})
vi.mock('../desktop-bridge', () => ({ canPickFolder: () => true, pickFolder: vi.fn() }))

function connect(settings: Partial<ChatSettings>): void {
  const client = createRpcClient(() => {})
  const rpc: RpcConnection = { ...client, features: ['project-worktree-roots'], worktreesDefault: '/home/me/.antumi/worktrees', close: () => {}, closed: new Promise(() => {}) }
  testCore.setState({ connection: 'connected', rpc, chatSettings: { promptSuggestions: true, ...settings } })
}

const render = () => renderToStaticMarkup(createElement(ProjectWorktreeRootDialog, { projectPath: '/code/app', name: 'app', onClose: () => {} }))

beforeEach(() => {
  setLocale('en')
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
})

describe('the project worktree location dialog', () => {
  it('shows the project\'s own folder and offers going back to the global setting', () => {
    connect({ worktreeRoot: '/data/worktrees', projectWorktreeRoots: { '/code/app': '/code/app/.antumi/worktrees' } })
    const html = render()
    expect(html).toContain('Worktree location')
    expect(html).toContain('app · /code/app')
    expect(html).toContain('Currently using: /code/app/.antumi/worktrees')
    expect(html).toContain('Use global setting')
  })

  it('shows the global folder when the project has none of its own', () => {
    connect({ worktreeRoot: '/data/worktrees', projectWorktreeRoots: {} })
    const html = render()
    expect(html).toContain('Currently using: /data/worktrees')
    expect(html).not.toContain('Use global setting')
  })

  it('falls back to the default folder when neither is set', () => {
    connect({ worktreeRoot: null, projectWorktreeRoots: {} })
    expect(render()).toContain('Currently using: /home/me/.antumi/worktrees')
  })
})
