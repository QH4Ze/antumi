import type { MessageValues, NoValues } from '../../shared/message-values'
import type { TextKey } from './i18n'

// The tour that shows a new user around: one card at a time beside the thing it names, the page
// underneath left as it is. Tables and geometry only; feature-tour-controller moves through it.

// The keys a step's title and body may be: plain sentences, with no values to pass.
export type TourText = { [K in TextKey]: MessageValues[K] extends NoValues ? K : never }[TextKey]

export type TourPage = 'overview' | 'conversation' | 'tasks' | 'agents'
export type TourSide = 'top' | 'right' | 'bottom' | 'left'

export type TourRect = { left: number; top: number; width: number; height: number }
// Where the card goes: its corner, the side of it that faces the target, and how far along that
// side the arrow sits.
export type TourPlacement = { side: TourSide; left: number; top: number; arrow: number }

export type TourStep = {
  // The data-tour-target on every element the ring covers.
  target: string
  // The page the target is on, entered before the step is looked for (tourRoute).
  page: TourPage
  // Where the card goes when it fits; the other sides follow in turn.
  side: TourSide
  title: TourText
  body: TourText
}

export const TOUR_STEPS: readonly TourStep[] = [
  { target: 'overview', page: 'overview', side: 'right', title: 'FeatureTour.overviewTitle', body: 'FeatureTour.overviewBody' },
  { target: 'new-conversation', page: 'overview', side: 'right', title: 'FeatureTour.conversationsTitle', body: 'FeatureTour.conversationsBody' },
  { target: 'composer', page: 'conversation', side: 'top', title: 'FeatureTour.composerTitle', body: 'FeatureTour.composerBody' },
  { target: 'group-chat', page: 'conversation', side: 'right', title: 'FeatureTour.groupChatTitle', body: 'FeatureTour.groupChatBody' },
  { target: 'new-task', page: 'tasks', side: 'bottom', title: 'FeatureTour.tasksTitle', body: 'FeatureTour.tasksBody' },
  { target: 'routines', page: 'overview', side: 'right', title: 'FeatureTour.routinesTitle', body: 'FeatureTour.routinesBody' },
  { target: 'new-agent', page: 'agents', side: 'bottom', title: 'FeatureTour.agentsTitle', body: 'FeatureTour.agentsBody' },
  { target: 'panels', page: 'overview', side: 'top', title: 'FeatureTour.panelsTitle', body: 'FeatureTour.panelsBody' },
  { target: 'help', page: 'overview', side: 'top', title: 'FeatureTour.helpTitle', body: 'FeatureTour.helpBody' }
]

export function tourStep(index: number): TourStep | undefined {
  return TOUR_STEPS[index]
}

// The pages to enter, in order, going from the step shown (`from`, null before the tour starts) to
// step `to`, which may be past the last one: that is the tour ending. Every page but the overview
// is left through the overview, which is what its own close shows.
export function tourRoute(from: number | null, to: number): readonly TourPage[] {
  const target = tourStep(to)
  if (!target) return from === null ? [] : ['overview']
  const current = from === null ? undefined : tourStep(from)
  if (current?.page === target.page) return []
  if (target.page === 'overview') return ['overview']
  return current && current.page !== 'overview' ? ['overview', target.page] : [target.page]
}

// What of the app's state says which page shows; the tour checks it is still on its step's page,
// since the page stays usable and the user may have gone elsewhere meanwhile.
export type TourView = {
  section: string
  overviewOpen: boolean
  settingsOpen: boolean
  marketOpen: boolean
  inboxOpen: boolean
  worktreesOpen: boolean
  routinesOpen: boolean
  selectedId: string | null
  conversationDraft: boolean
  agentProfilesTab: string
  selectedSquadId: string | null
  squadDraft: boolean
}

export function onTourPage(page: TourPage, view: TourView): boolean {
  if (view.settingsOpen || view.marketOpen) return false
  if (page === 'overview') return view.overviewOpen
  if (view.overviewOpen || view.inboxOpen || view.worktreesOpen || view.routinesOpen) return false
  if (page === 'conversation') return view.section === 'conversations' && view.conversationDraft
  if (page === 'tasks') return view.section === 'tasks' && view.selectedId === null
  return view.section === 'squads' && view.agentProfilesTab === 'profiles' && view.selectedSquadId === null && !view.squadDraft
}

// The one rect that holds them all.
export function mergeTourRects(rects: readonly TourRect[]): TourRect | null {
  if (rects.length === 0) return null
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height))
  return { left, top, width: right - left, height: bottom - top }
}

// The ring stands this far off what it rings, so it reads as a ring around the thing, on an orange
// button as on bare page: a gap, then the line.
export const TOUR_RING = 5

export function inflateTourRect(rect: TourRect, by: number): TourRect {
  return { left: rect.left - by, top: rect.top - by, width: rect.width + by * 2, height: rect.height + by * 2 }
}

export const TOUR_GAP = 10
// The room the card keeps from the window's edges.
const EDGE = 8
// How far in from either end of the card's edge the arrow stays.
const ARROW_INSET = 16
const SIDES: readonly TourSide[] = ['top', 'right', 'bottom', 'left']

function sidesFrom(first: TourSide): readonly TourSide[] {
  return [first, ...SIDES.filter((side) => side !== first)]
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}

// Where the card's corner goes on a side: beside the target it stands level with its middle,
// above or below it hangs from its middle.
function corner(target: TourRect, card: { width: number; height: number }, side: TourSide): { left: number; top: number } {
  const middle = target.left + target.width / 2
  const level = target.top + target.height / 2
  return {
    left: side === 'right' ? target.left + target.width + TOUR_GAP : side === 'left' ? target.left - card.width - TOUR_GAP : middle - card.width / 2,
    top: side === 'bottom' ? target.top + target.height + TOUR_GAP : side === 'top' ? target.top - card.height - TOUR_GAP : level - card.height / 2
  }
}

// The arrow on the card's edge that faces the target points at the target's middle, as far along
// that edge as the card allows.
export function tourArrow(side: TourSide, target: TourRect, card: TourRect): number {
  const across = side === 'top' || side === 'bottom'
  const at = across ? target.left + target.width / 2 - card.left : target.top + target.height / 2 - card.top
  const span = across ? card.width : card.height
  return Math.round(clamp(at, ARROW_INSET, span - ARROW_INSET))
}

export function sameTourRect(a: TourRect, b: TourRect): boolean {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
}

export function sameTourPlacement(a: TourPlacement, b: TourPlacement): boolean {
  return a.side === b.side && a.left === b.left && a.top === b.top && a.arrow === b.arrow
}

// The first side, the one asked for, where the card fits whole inside the window; failing every
// side, that first side again with the window's edges stopping the card.
export function placeTourCard(target: TourRect, card: { width: number; height: number }, viewport: { width: number; height: number }, side: TourSide): TourPlacement {
  for (const candidate of sidesFrom(side)) {
    const { left, top } = corner(target, card, candidate)
    const fits = left >= EDGE && top >= EDGE && left + card.width <= viewport.width - EDGE && top + card.height <= viewport.height - EDGE
    if (fits) return { side: candidate, left, top, arrow: tourArrow(candidate, target, { left, top, width: card.width, height: card.height }) }
  }
  const { left, top } = corner(target, card, side)
  const stopped = {
    left: clamp(left, EDGE, viewport.width - card.width - EDGE),
    top: clamp(top, EDGE, viewport.height - card.height - EDGE)
  }
  return { side, ...stopped, arrow: tourArrow(side, target, { ...stopped, width: card.width, height: card.height }) }
}

// Every element the step's ring covers that is on screen: laid out with a size, and so its ancestors.
export function findTourTargets(target: string): HTMLElement[] {
  if (typeof document === 'undefined') return []
  return [...document.querySelectorAll<HTMLElement>(`[data-tour-target="${target}"]`)].filter(isShown)
}

function isShown(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert]')) return false
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return false
  }
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

export function tourRectOf(targets: readonly HTMLElement[]): TourRect {
  return mergeTourRects(targets.map((element) => element.getBoundingClientRect())) ?? { left: 0, top: 0, width: 0, height: 0 }
}
