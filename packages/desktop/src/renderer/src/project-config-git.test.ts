import { container, elements, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ProjectConfigDialog } from './components/ProjectConfigDialog'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { BOX, connected, fakeCore, HERE } from './test-two-hosts'

let root: Root
let page: FakeElement
const branches = (git: boolean) => ({ path: '/code/app', git, branch: git ? 'main' : null, changes: 0, refs: [], elsewhere: {}, holders: {}, sharedWith: [] })
const core = (git: unknown) => fakeCore({ 'projects.branches': () => git }, ['conversation-start-branch', 'project-config-edit', 'coding-rules'])
const open = async () => {
  act(() => root.render(createElement(HostScope, { host: BOX }, createElement(ProjectConfigDialog, { projectPath: '/code/app', onClose: () => {} }))))
  await act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() })
}
const fields = () => elements(page, (each) => each.nodeName === 'TEXTAREA').map((each) => each.getAttribute('disabled') !== null)
const button = (label: string) => elements(page, (each) => each.nodeName === 'BUTTON' && each.textContent === label)[0]
const NOTE = 'This project is not in a Git repository'

beforeEach(() => {
  setLocale('en')
  // The same path is a repo on this computer, which is not the one asked about.
  connected(HERE, { rpc: core(branches(true)).rpc })
  tellHosts(told(HERE), told(BOX))
  const made = container()
  page = made.node
  root = createRoot(made.element)
})
afterEach(() => {
  act(() => root.unmount())
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

it('says a folder outside git has no use for a config before it is filled in, on the computer it is on', async () => {
  const box = core(branches(false))
  connected(BOX, { rpc: box.rpc })
  await open()
  expect(page.textContent).toContain(NOTE)
  expect(fields()).toEqual([true, true, true])
  expect(button('Save')?.getAttribute('disabled')).not.toBeNull()
  expect(button('Suggest from project')?.getAttribute('disabled')).not.toBeNull()
  // The way to the project's coding rules stays: those need no git.
  expect(button('Coding rules')?.getAttribute('disabled')).toBeNull()
  expect(box.params('projects.branches')).toEqual([{ path: '/code/app' }])
})

it.each([['a git repo', branches(true)], ['one core could not say it of', new Error('timed out')]])('leaves the form open for %s', async (_, git) => {
  const asked = core(git)
  connected(BOX, { rpc: asked.rpc })
  await open()
  expect(asked.params('projects.branches')).toHaveLength(1)
  expect(page.textContent).not.toContain(NOTE)
  expect(fields()).toEqual([false, false, false])
  expect(button('Save')?.getAttribute('disabled')).toBeNull()
})
