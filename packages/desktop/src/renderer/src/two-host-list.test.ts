import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConversationList } from './components/ConversationList'
import { useConfirmDialog } from './confirm-dialog'
import { useHostPreferences } from './host-preferences'
import { useBackendLocation } from './backend-location-state'
import { OutOfReachNotice } from './components/OutOfReach'
import { tellHostLinks, type HostLink } from './host-links'
import { HostScope } from './host-scope'
import { coreOf, registerHost, removeHost } from './hosts'
import type { HostKey } from '../../shared/backend-location'
import { setLocale } from './i18n'
import { setPreference, usePreferences } from './preferences'
import { useProjectKeys } from './project-keys'
import { renameProject } from './project-names'
import { BOX, byId, chat, connected, fakeCore, HERE, outOfReach, SILENT, uuid } from './test-two-hosts'
import { useWindow } from './window-store'

// Two computers in one list. What is drawn anew is counted at each row's own mark.
const drawn = vi.hoisted((): string[] => [])
vi.mock('./components/ConversationStatus', async (original) => ({
  ...await original<typeof import('./components/ConversationStatus')>(),
  ConversationMark: ({ conversation }: { conversation: { title: string } }) => { drawn.push(conversation.title); return null }
}))

let root: Root
let list: FakeElement
const draw = () => act(() => root.render(createElement(ConversationList)))
const withClass = (name: string) => elements(list, (each) => (each.getAttribute('class') ?? '').split(' ').includes(name))
const titles = () => withClass('task-row-title').map((each) => each.textContent)
const headings = () => withClass('conversation-group-fold').map((each) => each.textContent)
const marks = () => withClass('host-mark').map((each) => each.textContent)

beforeEach(() => {
  setLocale('en')
  connected(HERE, { conversations: byId(chat(1, 'Here old'), chat(5, 'Here new')) })
  connected(BOX, { conversations: byId(chat(3, 'Box middle'), chat(7, 'Box newest', { projectPaths: ['/code/other'] })) })
  usePreferences.setState({ ...usePreferences.getInitialState(), conversationKinds: 'all', conversationGroup: 'none', conversationSort: 'recent' }, true)
  useWindow.setState({ ...useWindow.getInitialState(), section: 'conversations' }, true)
  const made = container()
  list = made.node
  root = createRoot(made.element)
  drawn.length = 0
})
afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  removeHost(BOX)
})

describe('the conversation list of two computers', () => {
  it('puts both in one order, the rows of the other saying so', () => {
    draw()
    expect(titles()).toEqual(['Box newest', 'Here new', 'Box middle', 'Here old'])
    expect(marks()).toEqual(['box', 'box'])
  })

  it('says nothing of computers while there is one', () => {
    act(() => removeHost(BOX))
    draw()
    expect(titles()).toEqual(['Here new', 'Here old'])
    expect(marks()).toEqual([])
  })

  it('keeps the rows of one that failed after it had been up, as of one out of reach, and has none of one that never was', () => {
    const NAS: HostKey = 'ssh:nas'
    registerHost(NAS)
    const link = (key: HostKey, state: HostLink['state']): HostLink => ({ key, name: null, state })
    act(() => {
      outOfReach(BOX)
      tellHostLinks([link(HERE, 'up'), link(BOX, 'failed'), link(NAS, 'failed')])
    })
    draw()
    expect(titles()).toEqual(['Box newest', 'Here new', 'Box middle', 'Here old'])
    expect(marks()).toEqual(['boxConnection lost', 'boxConnection lost'])
    const dimmed = elements(list, (each) => each.getAttribute('data-interrupted') !== null && (each.getAttribute('class') ?? '').includes('conversation-row'))
    expect(dimmed).toHaveLength(2)
    act(() => { removeHost(NAS); tellHostLinks([]) })
  })

  it('says of one that failed where to see why and try again', () => {
    act(() => root.render(createElement(HostScope, { host: BOX }, createElement(OutOfReachNotice))))
    expect(list.textContent).toBe('')
    act(() => { outOfReach(BOX); tellHostLinks([{ key: BOX, name: null, state: 'interrupted' }]) })
    expect(list.textContent).toBe('box can\'t be reached. This is what it last said; you can go on once it is back.')
    act(() => tellHostLinks([{ key: BOX, name: null, state: 'failed' }]))
    expect(list.textContent).toContain('try again in Runtime location')
    const [button] = elements(list, (each) => each.nodeName === 'BUTTON')
    if (!button) throw new Error('no way to its row')
    act(() => handler(button, 'onClick')({}))
    expect(useWindow.getState()).toMatchObject({ settingsOpen: true, settingsSection: 'backend-location' })
    expect(useBackendLocation.getState().open).toBe(BOX)
    act(() => tellHostLinks([]))
  })

  it('leaves the rows of one computer as they are while the other changes', () => {
    draw()
    drawn.length = 0
    act(() => coreOf(BOX).setState((s) => ({ conversations: { ...s.conversations, [uuid(3)]: chat(3, 'Box middle', { updatedAt: 9 }) } })))
    expect(titles()).toEqual(['Box middle', 'Box newest', 'Here new', 'Here old'])
    expect(drawn).toEqual(['Box middle'])
  })

  it('keeps a project of the same path on each apart, folded and ordered by itself', () => {
    act(() => setPreference('conversationGroup', 'project'))
    draw()
    expect(headings()).toEqual(['APapp2', 'APappbox1', 'OTotherbox1'])
    const second = withClass('conversation-group-fold')[1]
    if (!second) throw new Error('no second group')
    act(() => handler(second, 'onClick')({}))
    expect(titles()).toEqual(['Here new', 'Here old', 'Box newest'])
    expect(useHostPreferences.of(BOX).getState().foldedConversationGroups).toEqual(['project:project:/code/app'])
    expect(useHostPreferences.of(HERE).getState().foldedConversationGroups).toEqual([])
  })

  it('groups by computer, and keeps to one', () => {
    act(() => setPreference('conversationGroup', 'host'))
    draw()
    expect(headings()).toEqual(['This computer2', 'box2'])
    act(() => { setPreference('conversationGroup', 'none'); setPreference('conversationHiddenHosts', [HERE]) })
    expect(titles()).toEqual(['Box newest', 'Box middle'])
    // The one it is kept to is gone: what there is shows.
    act(() => removeHost(BOX))
    expect(titles()).toEqual(['Here new', 'Here old'])
  })

  it('holds the pinned and the archived of both in one group each', () => {
    act(() => {
      coreOf(HERE).setState({ conversations: byId(chat(1, 'Here pinned', { pinnedAt: 1 }), chat(2, 'Here archived', { archivedAt: 2 })) })
      coreOf(BOX).setState({ conversations: byId(chat(3, 'Box pinned', { pinnedAt: 1 }), chat(4, 'Box archived', { archivedAt: 2 })) })
      setPreference('showArchivedConversations', true)
    })
    draw()
    expect(headings()).toEqual(['Pinned2', 'Archived2'])
    expect(titles()).toEqual(['Box pinned', 'Here pinned', 'Box archived', 'Here archived'])
  })

  it('keeps the groups in their own order by hand, each computer\'s rows after another\'s', () => {
    const november = new Date(2026, 10, 5).getTime()
    const december = new Date(2026, 11, 5).getTime()
    act(() => {
      coreOf(HERE).setState({ conversations: byId(chat(1, 'Here November', { updatedAt: november })) })
      coreOf(BOX).setState({ conversations: byId(chat(3, 'Box pinned', { pinnedAt: 1 }), chat(4, 'Box December', { updatedAt: december }), chat(6, 'Box November', { updatedAt: november + 1 })) })
      setPreference('conversationSort', 'manual')
    })
    draw()
    expect(titles()).toEqual(['Box pinned', 'Here November', 'Box December', 'Box November'])
    act(() => setPreference('conversationGroup', 'month'))
    expect(titles()).toEqual(['Box pinned', 'Box December', 'Here November', 'Box November'])
  })

  it('keeps the rows of a computer out of reach, dimmed, until it is back', () => {
    draw()
    act(() => outOfReach(BOX))
    expect(titles()).toEqual(['Box newest', 'Here new', 'Box middle', 'Here old'])
    expect(withClass('conversation-row').map((each) => each.getAttribute('data-interrupted'))).toEqual(['true', null, 'true', null])
    expect(marks()).toEqual(['boxConnection lost', 'boxConnection lost'])
    act(() => connected(BOX))
    expect(withClass('conversation-row').map((each) => each.getAttribute('data-interrupted'))).toEqual([null, null, null, null])
    act(() => removeHost(BOX))
    expect(titles()).toEqual(['Here new', 'Here old'])
  })
})

describe('one repository on two computers', () => {
  const KEY = 'github.com/acme/app'
  const sameRepository = () => act(() => {
    useProjectKeys.of(HERE).setState({ '/code/app': KEY })
    useProjectKeys.of(BOX).setState({ '/srv/app': KEY, '/code/other': null })
  })
  const heading = (at: number) => {
    const found = withClass('conversation-group-fold')[at]
    if (!found) throw new Error('no such group')
    return found
  }
  const headingMark = () => withClass('host-mark').flatMap((each) => each.getAttribute('aria-label') ?? [])

  beforeEach(() => {
    act(() => {
      setPreference('conversationGroup', 'project')
      coreOf(BOX).setState({ conversations: byId(chat(3, 'Box middle', { projectPaths: ['/srv/app'] }), chat(7, 'Box newest', { projectPaths: ['/code/other'] })) })
    })
  })

  it('is one group of the rows of both in the order of the list, saying which computers it is on', () => {
    draw()
    expect(headings()).toEqual(['APapp2', 'APappbox1', 'OTotherbox1'])
    sameRepository()
    expect(headings()).toEqual(['APapp3', 'OTotherbox1'])
    expect(titles()).toEqual(['Here new', 'Box middle', 'Here old', 'Box newest'])
    expect(headingMark()).toEqual(['This computer, box'])
    // Under it only the other computer's row says where it is; under one computer's project none does.
    expect(marks()).toEqual(['', 'box', 'box'])
  })

  it('keeps a worktree of it on this computer a group of its own', () => {
    act(() => coreOf(HERE).setState({ conversations: byId(chat(1, 'Here old'), chat(5, 'In a worktree', { projectPaths: ['/wt/fix'] })) }))
    act(() => {
      useProjectKeys.of(HERE).setState({ '/code/app': KEY, '/wt/fix': { worktreeOf: KEY } })
      useProjectKeys.of(BOX).setState({ '/srv/app': KEY })
    })
    draw()
    expect(headings()).toEqual(['APapp2', 'FIfix1', 'OTotherbox1'])
    expect(headingMark()).toEqual(['This computer, box'])
  })

  it('folds on this computer, and goes by the first name given on either', () => {
    sameRepository()
    draw()
    act(() => handler(heading(0), 'onClick')({}))
    expect(titles()).toEqual(['Box newest'])
    expect(useHostPreferences.of(HERE).getState().foldedConversationGroups).toEqual(['project:project:/code/app'])
    expect(useHostPreferences.of(BOX).getState().foldedConversationGroups).toEqual([])
    act(() => renameProject(BOX, '/srv/app', 'Storefront'))
    expect(headings()[1]).toMatch(/^APStorefront3/)
    act(() => renameProject(HERE, '/code/app', 'App'))
    expect(headings()[0]).toMatch(/^APApp3/)
  })

  it('keeps each computer\'s rows in the order set by hand there', () => {
    sameRepository()
    act(() => {
      setPreference('conversationSort', 'manual')
      useHostPreferences.of(HERE).setState({ conversationSidebarOrder: { projects: [], rows: { 'project:/code/app': [uuid(1), uuid(5)] }, children: {} } })
    })
    draw()
    expect(titles()).toEqual(['Here old', 'Here new', 'Box middle', 'Box newest'])
  })

  it('is an ordinary project again once the other computer is gone', () => {
    sameRepository()
    draw()
    act(() => removeHost(BOX))
    expect(headings()).toEqual(['APapp2'])
    expect(marks()).toEqual([])
  })
})

describe('dragging in a project of two computers', () => {
  const KEY = 'github.com/acme/app'
  const MOVES = ['conversation-archive', 'attention-summaries', 'discussions', 'conversation-move-project']
  const transfer = { setData: () => {}, effectAllowed: '', dropEffect: '' }
  const item = (title: string) => {
    const found = elements(list, (each) => each.nodeName === 'LI' && each.textContent.includes(title))[0]
    if (!found) throw new Error(`no row ${title}`)
    return found
  }
  const grip = (title: string) => {
    const found = withClass('conversation-row').find((each) => each.textContent.includes(title))
    if (!found) throw new Error(`no row ${title}`)
    return found
  }
  const group = (name: string) => {
    const found = withClass('conversation-group').find((each) => each.getAttribute('aria-label') === name)
    if (!found) throw new Error(`no group ${name}`)
    return found
  }
  const headingOf = (name: string) => {
    const [title] = elements(group(name), (each) => each.nodeName === 'H3')
    if (!title) throw new Error(`no heading ${name}`)
    return title
  }
  const lift = (from: FakeElement) => act(() => handler(from, 'onDragStart')({ dataTransfer: transfer }))
  // Over the lower half of it, as every box is of no height here. Answers whether it may be dropped.
  const over = (at: FakeElement) => {
    let taken = false
    act(() => handler(at, 'onDragOver')({ currentTarget: at, clientY: 1, dataTransfer: transfer, preventDefault: () => { taken = true } }))
    return taken
  }
  const drop = (at: FakeElement) => act(async () => { handler(at, 'onDrop')({ currentTarget: at, clientY: 1, dataTransfer: transfer, preventDefault: () => {} }) })
  const refused = () => elements(list, (each) => each.getAttribute('data-drop-refused') === 'true')
  const orders = () => [HERE, BOX].map((host) => useHostPreferences.of(host).getState().conversationSidebarOrder)

  beforeEach(() => {
    act(() => {
      setPreference('conversationGroup', 'project')
      setPreference('conversationSort', 'manual')
      connected(HERE, { rpc: fakeCore({}, MOVES).rpc, conversations: byId(chat(1, 'Here old'), chat(5, 'Here new'), chat(6, 'Here notes', { projectPaths: ['/code/notes'] })) })
      connected(BOX, { rpc: fakeCore({}, MOVES).rpc, conversations: byId(chat(2, 'Box old', { projectPaths: ['/srv/app'] }), chat(3, 'Box middle', { projectPaths: ['/srv/app'] }), chat(7, 'Box newest', { projectPaths: ['/code/other'] })) })
      useProjectKeys.of(HERE).setState({ '/code/app': KEY })
      useProjectKeys.of(BOX).setState({ '/srv/app': KEY })
      for (const host of [HERE, BOX]) useHostPreferences.of(host).setState({ pinnedProjects: [], conversationSidebarOrder: { projects: [], rows: {}, children: {} } })
    })
    draw()
  })

  it('orders a row among those of its own computer', async () => {
    lift(grip('Box middle'))
    expect(over(item('Box old'))).toBe(true)
    await drop(item('Box old'))
    expect(titles().slice(0, 4)).toEqual(['Here new', 'Here old', 'Box old', 'Box middle'])
    expect(orders()).toEqual([{ projects: [], rows: {}, children: {} }, { projects: [], rows: { 'project:/srv/app': [uuid(2), uuid(3)] }, children: {} }])
  })

  it('refuses a row among those of the other computer, and says so where it is held', async () => {
    const before = orders()
    lift(grip('Here new'))
    expect(over(item('Box old'))).toBe(false)
    expect(over(group('app'))).toBe(false)
    expect(refused()).toEqual([item('Box old')])
    await drop(item('Box old'))
    expect(orders()).toEqual(before)
    act(() => handler(grip('Here new'), 'onDragEnd')({}))
    expect(refused()).toEqual([])
  })

  it('moves a row to the project where its own computer has it, over whichever of its rows', async () => {
    lift(grip('Box newest'))
    expect(over(item('Here new'))).toBe(false)
    expect(refused()).toEqual([])
    expect(over(group('app'))).toBe(true)
    expect(group('app').getAttribute('data-project-drop')).toBe('true')
    await drop(group('app'))
    expect(useConfirmDialog.getState().asking).not.toBeNull()
    const box = fakeCore({ 'conversations.moveToProject': () => chat(7, 'Box newest', { projectPaths: ['/srv/app'] }) }, MOVES)
    act(() => coreOf(BOX).setState({ rpc: box.rpc }))
    await act(async () => { useConfirmDialog.getState().asking?.answer(true); for (let turn = 0; turn < 10; turn++) await Promise.resolve() })
    expect(box.params('conversations.moveToProject')).toEqual([{ id: uuid(7), projectPath: '/srv/app' }])
  })

  it('refuses a row over a project its computer does not have', () => {
    lift(grip('Here new'))
    expect(over(group('other'))).toBe(false)
    expect(refused()).toEqual([group('other')])
    // One of its own takes it.
    expect(over(group('notes'))).toBe(true)
    expect(refused()).toEqual([])
  })

  it('orders projects among those of one computer only', async () => {
    const heading = (name: string) => {
      const found = withClass('conversation-group-fold').find((each) => each.textContent.includes(name))
      if (!found) throw new Error(`no heading ${name}`)
      return found
    }
    lift(heading('other'))
    expect(over(headingOf('app'))).toBe(false)
    expect(refused()).toEqual([headingOf('app')])
    act(() => handler(heading('other'), 'onDragEnd')({}))
    lift(heading('app'))
    expect(over(headingOf('notes'))).toBe(true)
    await drop(headingOf('notes'))
    expect(headings().map((each) => each.replace(/^[A-Z]+/, ''))).toEqual(['notes1', 'app4', 'otherbox1'])
  })

  it('orders a project pinned only on the other computer among the pinned ones', async () => {
    const names = () => headings().map((each) => each.replace(/^[A-Z]+/, ''))
    const heading = (name: string) => {
      const found = withClass('conversation-group-fold').find((each) => each.textContent.includes(name))
      if (!found) throw new Error(`no heading ${name}`)
      return found
    }
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    const step = (name: string, key: string) => act(() => handler(heading(name), 'onKeyDown')({ key, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: () => {} }))
    act(() => {
      useHostPreferences.of(HERE).setState({ pinnedProjects: ['/code/notes'] })
      useHostPreferences.of(BOX).setState({ pinnedProjects: ['/srv/app'] })
    })
    expect(names()).toEqual(['notes1', 'app4', 'otherbox1'])
    lift(heading('notes'))
    expect(over(headingOf('app'))).toBe(true)
    await drop(headingOf('app'))
    expect(names()).toEqual(['app4', 'notes1', 'otherbox1'])
    step('app', 'ArrowDown')
    expect(names()).toEqual(['notes1', 'app4', 'otherbox1'])
    step('app', 'ArrowUp')
    expect(names()).toEqual(['app4', 'notes1', 'otherbox1'])
    expect(orders().map(({ projects }) => projects)).toEqual([['project:/code/app', 'project:/code/notes'], []])
  })
})

describe('a search over two computers', () => {
  const search = (text: string) => {
    const toggle = withClass('sidebar-search-toggle')[0]
    if (!toggle) throw new Error('no search')
    act(() => handler(toggle, 'onClick')({}))
    const input = elements(list, (each) => each.nodeName === 'INPUT')[0]
    if (!input) throw new Error('no box')
    act(() => handler(input, 'onChange')({ target: { value: text } }))
  }

  it('shows what one answers while the other keeps silent, and says nothing was found only once that one had its time', async () => {
    vi.useFakeTimers()
    try {
      const box = fakeCore({ 'conversations.search': (params) => JSON.stringify(params).includes('needle') ? [{ conversationId: uuid(3), snippet: 'the needle' }] : [] })
      const here = fakeCore({ 'conversations.search': () => SILENT })
      act(() => { coreOf(BOX).setState({ rpc: box.rpc }); coreOf(HERE).setState({ rpc: here.rpc }) })
      draw()
      search('needle')
      await act(() => vi.advanceTimersByTimeAsync(300))
      expect(titles()).toEqual(['Box middle'])
      expect(here.params('conversations.search')).toHaveLength(1)
      const input = elements(list, (each) => each.nodeName === 'INPUT')[0]
      if (!input) throw new Error('no box')
      act(() => handler(input, 'onChange')({ target: { value: 'nothing' } }))
      await act(() => vi.advanceTimersByTimeAsync(300))
      expect(withClass('task-list-empty')).toHaveLength(0)
      await act(() => vi.advanceTimersByTimeAsync(6000))
      expect(withClass('task-list-empty')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
