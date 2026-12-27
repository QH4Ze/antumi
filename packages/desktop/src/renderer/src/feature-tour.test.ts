import { describe, expect, it } from 'vitest'
import { TOUR_STEPS, inflateTourRect, onTourPage, type TourView, mergeTourRects, placeTourCard, sameTourRect, tourArrow, tourRoute, type TourRect } from './feature-tour'

const viewport = { width: 1200, height: 800 }
const card = { width: 300, height: 140 }
const entry = (left: number, top: number, width = 160, height = 32): TourRect => ({ left, top, width, height })

const overlaps = (a: TourRect, b: TourRect): boolean =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

describe('the steps of the tour', () => {
  it('name one target each, and start and end on the overview', () => {
    expect(TOUR_STEPS.map((step) => step.target)).toEqual([...new Set(TOUR_STEPS.map((step) => step.target))])
    expect(TOUR_STEPS.every((step) => step.title.startsWith('FeatureTour.') && step.body.startsWith('FeatureTour.'))).toBe(true)
    expect(TOUR_STEPS[0]?.page).toBe('overview')
    expect(TOUR_STEPS.at(-1)?.page).toBe('overview')
  })

  it('has a step for each of the main features, a new conversation and a group chat each', () => {
    expect(TOUR_STEPS.map((step) => step.target)).toEqual([
      'overview', 'new-conversation', 'composer', 'group-chat', 'new-task', 'routines', 'new-agent', 'panels', 'help'
    ])
    expect(TOUR_STEPS.map((step) => step.page)).toEqual([
      'overview', 'overview', 'conversation', 'conversation', 'tasks', 'overview', 'agents', 'overview', 'overview'
    ])
  })
})

describe('tourRoute', () => {
  it('opens the overview as the tour starts, wherever the user was', () => {
    expect(tourRoute(null, 0)).toEqual(['overview'])
  })

  it('opens nothing between steps on the same page', () => {
    expect(tourRoute(0, 1)).toEqual([])
    expect(tourRoute(2, 3)).toEqual([])
    expect(tourRoute(7, 8)).toEqual([])
  })

  it('opens the page a step is on, and leaves any other through the overview', () => {
    expect(tourRoute(1, 2)).toEqual(['conversation'])
    expect(tourRoute(3, 4)).toEqual(['overview', 'tasks'])
    expect(tourRoute(4, 5)).toEqual(['overview'])
    expect(tourRoute(5, 6)).toEqual(['agents'])
    expect(tourRoute(6, 7)).toEqual(['overview'])
  })

  it('goes back the same way', () => {
    expect(tourRoute(3, 1)).toEqual(['overview'])
    expect(tourRoute(6, 2)).toEqual(['overview', 'conversation'])
    expect(tourRoute(5, 2)).toEqual(['conversation'])
  })

  it('ends on the overview', () => {
    expect(tourRoute(8, TOUR_STEPS.length)).toEqual(['overview'])
    expect(tourRoute(4, TOUR_STEPS.length)).toEqual(['overview'])
  })
})

describe('inflateTourRect', () => {
  it('grows a rect by the same amount on every side', () => {
    expect(inflateTourRect(entry(100, 50, 40, 20), 5)).toEqual({ left: 95, top: 45, width: 50, height: 30 })
  })
})

describe('mergeTourRects', () => {
  it('holds every rect, and nothing with none to hold', () => {
    expect(mergeTourRects([])).toBeNull()
    expect(mergeTourRects([entry(10, 20)])).toEqual(entry(10, 20))
    expect(mergeTourRects([entry(100, 300), entry(40, 500, 60, 20)])).toEqual({ left: 40, top: 300, width: 220, height: 220 })
  })
})

describe('placeTourCard', () => {
  it('stands beside the target on the side asked for, level with its middle', () => {
    const target = entry(12, 100)
    const placed = placeTourCard(target, card, viewport, 'right')
    expect(placed.side).toBe('right')
    expect(placed.left).toBe(target.left + target.width + 10)
    expect(placed.top + card.height / 2).toBe(target.top + target.height / 2)
  })

  it('hangs below the target from its middle', () => {
    const target = entry(800, 60)
    const placed = placeTourCard(target, card, viewport, 'bottom')
    expect(placed.side).toBe('bottom')
    expect(placed.top).toBe(target.top + target.height + 10)
    expect(placed.left + card.width / 2).toBe(target.left + target.width / 2)
  })

  it('takes another side where the one asked for has no room', () => {
    const placed = placeTourCard(entry(900, 40), card, viewport, 'right')
    expect(placed.side).toBe('bottom')
    expect(placed.left).toBeGreaterThanOrEqual(8)
    expect(placed.top).toBeGreaterThanOrEqual(8)
    expect(placed.left + card.width).toBeLessThanOrEqual(viewport.width - 8)
    expect(placed.top + card.height).toBeLessThanOrEqual(viewport.height - 8)
    expect(overlaps({ ...placed, width: card.width, height: card.height }, entry(900, 40))).toBe(false)
  })

  it('keeps the card inside the window when no side has room, on the side asked for', () => {
    const small = { width: 320, height: 200 }
    const target = entry(60, 30, 200, 140)
    const placed = placeTourCard(target, card, small, 'right')
    expect(placed.side).toBe('right')
    expect(placed.left).toBeGreaterThanOrEqual(8)
    expect(placed.top).toBeGreaterThanOrEqual(8)
    expect(placed.left + card.width).toBeLessThanOrEqual(small.width - 8)
    expect(placed.top + card.height).toBeLessThanOrEqual(small.height - 8)
  })
})

describe('tourArrow', () => {
  it('points at the middle of the target', () => {
    const target = entry(100, 100)
    const beside = { left: 270, top: 46, width: 300, height: 140 }
    expect(tourArrow('right', target, beside)).toBe(70)
    expect(tourArrow('bottom', target, { left: 80, top: 142, width: 300, height: 140 })).toBe(100)
  })

  it('stays on the card when the target is off at one end of it', () => {
    const card = { left: 20, top: 20, width: 300, height: 140 }
    expect(tourArrow('top', entry(-400, 0, 10, 10), card)).toBe(16)
    expect(tourArrow('top', entry(5000, 0, 10, 10), card)).toBe(284)
    expect(tourArrow('left', entry(0, -400, 10, 10), card)).toBe(16)
  })
})

describe('sameTourRect', () => {
  it('tells a moved or resized target from one that stayed', () => {
    const rect = entry(1, 2, 3, 4)
    expect(sameTourRect(rect, entry(1, 2, 3, 4))).toBe(true)
    expect(sameTourRect(rect, entry(1, 2, 3, 5))).toBe(false)
    expect(sameTourRect(rect, entry(2, 2, 3, 4))).toBe(false)
  })
})

describe('onTourPage', () => {
  const view = (patch: Partial<TourView>): TourView => ({
    section: 'tasks', overviewOpen: false, settingsOpen: false, marketOpen: false, inboxOpen: false, worktreesOpen: false, routinesOpen: false,
    selectedId: null, conversationDraft: false, agentProfilesTab: 'profiles', selectedSquadId: null, squadDraft: false, ...patch
  })

  it('knows each page by what shows', () => {
    expect(onTourPage('overview', view({ overviewOpen: true }))).toBe(true)
    expect(onTourPage('conversation', view({ section: 'conversations', conversationDraft: true }))).toBe(true)
    expect(onTourPage('tasks', view({}))).toBe(true)
    expect(onTourPage('agents', view({ section: 'squads' }))).toBe(true)
  })

  it('is off the page once the user went elsewhere', () => {
    expect(onTourPage('tasks', view({ overviewOpen: true }))).toBe(false)
    expect(onTourPage('tasks', view({ selectedId: 'task-1' }))).toBe(false)
    expect(onTourPage('conversation', view({ section: 'conversations', conversationDraft: false }))).toBe(false)
    expect(onTourPage('conversation', view({ section: 'conversations', conversationDraft: true, routinesOpen: true }))).toBe(false)
    expect(onTourPage('conversation', view({ section: 'conversations', conversationDraft: true, marketOpen: true }))).toBe(false)
    expect(onTourPage('overview', view({ overviewOpen: true, marketOpen: true }))).toBe(false)
    expect(onTourPage('agents', view({ section: 'squads', agentProfilesTab: 'squads' }))).toBe(false)
    expect(onTourPage('overview', view({ overviewOpen: true, settingsOpen: true }))).toBe(false)
  })
})
