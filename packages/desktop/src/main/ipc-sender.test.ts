import { describe, expect, it } from 'vitest'
import { createIpcSenderGuards } from './ipc-sender'

type FakeFrame = { id: string }
type FakeSender = { id: string; mainFrame: FakeFrame }

const makeSender = (id: string): FakeSender => ({ id, mainFrame: { id: `${id}-main` } })

describe('createIpcSenderGuards', () => {
  const main = makeSender('main')
  const panel = makeSender('panel')
  const popup = makeSender('popup')
  const pet = makeSender('pet')
  const guards = createIpcSenderGuards<FakeSender>({
    isMain: (sender) => sender === main,
    isPanel: (sender) => sender === panel
  })

  it('allows only the main window main frame for main-only handlers', () => {
    expect(guards.isMainWindow({ sender: main, senderFrame: main.mainFrame })).toBe(true)
    expect(guards.isMainWindow({ sender: main, senderFrame: { id: 'subframe' } })).toBe(false)
    expect(guards.isMainWindow({ sender: main, senderFrame: null })).toBe(false)
    expect(guards.isMainWindow({ sender: panel, senderFrame: panel.mainFrame })).toBe(false)
    expect(guards.isMainWindow({ sender: popup, senderFrame: popup.mainFrame })).toBe(false)
    expect(guards.isMainWindow({ sender: pet, senderFrame: pet.mainFrame })).toBe(false)
  })

  it('allows main and detached panel main frames for app-window handlers and rejects popups/pets/subframes', () => {
    expect(guards.isAppWindow({ sender: main, senderFrame: main.mainFrame })).toBe(true)
    expect(guards.isAppWindow({ sender: panel, senderFrame: panel.mainFrame })).toBe(true)
    expect(guards.isAppWindow({ sender: panel, senderFrame: { id: 'iframe' } })).toBe(false)
    expect(guards.isAppWindow({ sender: popup, senderFrame: popup.mainFrame })).toBe(false)
    expect(guards.isAppWindow({ sender: pet, senderFrame: pet.mainFrame })).toBe(false)
  })

  it('allows every window of the app, but no subframe, for handlers the card and the pet use too', () => {
    for (const sender of [main, panel, popup, pet]) {
      expect(guards.isMainFrame({ sender, senderFrame: sender.mainFrame })).toBe(true)
      expect(guards.isMainFrame({ sender, senderFrame: { id: 'iframe' } })).toBe(false)
      expect(guards.isMainFrame({ sender, senderFrame: null })).toBe(false)
    }
  })
})
