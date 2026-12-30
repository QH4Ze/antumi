import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { usePreferences } from '../preferences'
import { renderToStaticMarkup } from '../test-host'
import { useWindow } from '../window-store'
import { AppPet } from './AppPet'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, innerWidth: 1440, innerHeight: 900, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
// A static render reads a store's first state unless it is asked for the one it has.
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})
vi.mock('./PetStage', () => ({ PetStage: () => null }))
vi.mock('./PetPermissionBubble', () => ({ PetPermissionBubble: () => 'the card' }))
vi.mock('../pet-companion-state', async (importOriginal) => ({
  ...await importOriginal<object>(),
  selectDesktopPetPendingRequests: () => ({ backgroundPendingQueue: [{ conversationId: 'a' }], target: null })
}))

const cardShown = () => renderToStaticMarkup(createElement(AppPet)).includes('the card')

beforeEach(() => {
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ petMode: 'in-app', petLevel: 'medium', petShowPermissionBubble: true, petDnd: false })
})

it('opens its card for a waiting request by itself, but not over the overview that lists it', () => {
  useWindow.setState({ overviewOpen: false, section: 'tasks' })
  expect(cardShown()).toBe(true)
  useWindow.setState({ overviewOpen: true, guideOpen: false, overviewAway: false })
  expect(cardShown()).toBe(false)
})

it.each([
  ['the overview is in a window of its own', { overviewAway: true }],
  ['the guide lies over the overview', { guideOpen: true }]
])('opens it while %s, which lists nothing here', (_name, state) => {
  useWindow.setState({ overviewOpen: true, guideOpen: false, overviewAway: false, ...state })
  expect(cardShown()).toBe(true)
})
