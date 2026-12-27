import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { selectConversation } from '../core-store'
import { openOverview, useWindow } from '../window-store'
import {
  endFeatureTour,
  featureTourTargetFound,
  nextFeatureTour,
  passFeatureTourStep,
  previousFeatureTour,
  startFeatureTour,
  useFeatureTour
} from '../feature-tour-controller'
import { TOUR_STEPS } from '../feature-tour'
import { setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { FeatureTour } from './FeatureTour'
import { TEST_HOST, testCore, renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const render = () => renderToStaticMarkup(createElement(FeatureTour))
const state = () => useWindow.getState()
// The overview keeps the tasks section under it, so the board is the tasks section without the overview over it.
const page = () => ({ overview: state().overviewOpen, conversation: state().conversationDraft, tasks: state().section === 'tasks' && !state().overviewOpen, agents: state().section === 'squads' })

beforeEach(() => {
  testCore.setState({ ...testCore.getInitialState() }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES }, true)
  useFeatureTour.setState({ step: null, missing: 0 })
  setLocale('zh-CN')
})

describe('FeatureTour', () => {
  it('shows nothing until it starts', () => {
    expect(render()).toBe('')
  })

  it('starts at the overview, wherever the user was, on the first step', () => {
    useWindow.setState({ section: 'conversations', selectedConversationId: 'conversation-1', conversationDraft: true, overviewOpen: false, settingsOpen: true })
    startFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState()).toEqual({ step: 0, missing: 0 })
    expect(state().selectedConversationId).toBeNull()
    expect(state().conversationDraft).toBe(false)
    expect(state().settingsOpen).toBe(false)
    expect(state().overviewOpen).toBe(true)
    const html = render()
    expect(html).toContain('先看总览')
    expect(html).toContain('随时按 Esc 退出导览。')
    expect(html).toContain('1 / 9')
    expect(html).toContain('下一步<svg')
    expect(html).toContain('aria-label="跳过导览"')
    expect(html).not.toContain('上一步')
  })

  it('opens the page each step is on and leaves it through the overview', () => {
    startFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: true, conversation: false, tasks: false, agents: false })
    nextFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: true, conversation: false, tasks: false, agents: false })
    nextFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(2)
    expect(page()).toEqual({ overview: false, conversation: true, tasks: false, agents: false })
    expect(render()).toContain('aria-label="新会话"')
    nextFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: false, conversation: true, tasks: false, agents: false })
    expect(render()).toContain('aria-label="几个 Agent 一起讨论"')
    nextFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: false, conversation: false, tasks: true, agents: false })
    expect(render()).toContain('aria-label="把活交给任务"')
    nextFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: true, conversation: false, tasks: false, agents: false })
    nextFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: false, conversation: false, tasks: false, agents: true })
    nextFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: true, conversation: false, tasks: false, agents: false })
    expect(useFeatureTour.getState().step).toBe(8)
  })

  it('goes back the same way', () => {
    startFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    previousFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(3)
    expect(page()).toEqual({ overview: false, conversation: true, tasks: false, agents: false })
    const html = render()
    expect(html).toContain('4 / 9')
    expect(html).toContain('上一步</button>')
    expect(html).not.toContain('随时按 Esc 退出导览。')
    previousFeatureTour(TEST_HOST)
    previousFeatureTour(TEST_HOST)
    previousFeatureTour(TEST_HOST)
    previousFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(0)
    expect(page().overview).toBe(true)
  })

  it('ends on the overview with Done in place of Next on the last step', () => {
    useFeatureTour.setState({ step: TOUR_STEPS.length - 1, missing: 0 })
    const html = render()
    expect(html).toContain(`${TOUR_STEPS.length} / ${TOUR_STEPS.length}`)
    expect(html).toContain('>完成</button>')
    expect(html).toContain('上一步</button>')
    expect(html).not.toContain('下一步')
    useFeatureTour.setState({ step: 2, missing: 0 })
    endFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState().step).toBeNull()
    expect(page()).toEqual({ overview: true, conversation: false, tasks: false, agents: false })
    expect(render()).toBe('')
    endFeatureTour(TEST_HOST)
    expect(page().overview).toBe(true)
  })

  it('passes over a step whose target never shows, and ends when no step has one', () => {
    startFeatureTour(TEST_HOST)
    passFeatureTourStep(TEST_HOST)
    expect(useFeatureTour.getState()).toEqual({ step: 1, missing: 1 })
    featureTourTargetFound()
    expect(useFeatureTour.getState()).toEqual({ step: 1, missing: 0 })
    for (let passed = 0; passed < TOUR_STEPS.length; passed += 1) passFeatureTourStep(TEST_HOST)
    expect(useFeatureTour.getState().step).toBeNull()
    expect(page().overview).toBe(true)
  })

  it('passes over a missing step the way the user is going', () => {
    startFeatureTour(TEST_HOST)
    for (let step = 0; step < 5; step += 1) nextFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(5)
    previousFeatureTour(TEST_HOST)
    passFeatureTourStep(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(3)
    expect(page().conversation).toBe(true)
    nextFeatureTour(TEST_HOST)
    passFeatureTourStep(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(5)
  })

  it('opens the next step\'s page again when the user left it meanwhile', () => {
    startFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    nextFeatureTour(TEST_HOST)
    expect(page().conversation).toBe(true)
    openOverview()
    nextFeatureTour(TEST_HOST)
    expect(useFeatureTour.getState().step).toBe(3)
    expect(page()).toEqual({ overview: false, conversation: true, tasks: false, agents: false })
    testCore.setState({ conversations: {} })
    selectConversation('conversation-1')
    previousFeatureTour(TEST_HOST)
    expect(page()).toEqual({ overview: false, conversation: true, tasks: false, agents: false })
  })
})
