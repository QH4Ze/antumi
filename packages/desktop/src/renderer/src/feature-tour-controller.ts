import { create } from 'zustand'
import { openConversationDraft, selectTask } from './core-store'
import type { HostKey } from '../../shared/backend-location'
import { openOverview, selectSquad, useWindow } from './window-store'
import { TOUR_STEPS, onTourPage, tourRoute, tourStep, type TourPage } from './feature-tour'

// Which step of the tour is showing, null when none is; and how many steps in a row had no target
// on screen, so a tour that finds nothing ends instead of circling.
export const useFeatureTour = create<{ step: number | null; missing: number }>()(() => ({ step: null, missing: 0 }))

// How each page is opened. The overview is also how every other page is left (tourRoute).
const ENTER_PAGE: Record<TourPage, (host: HostKey) => void> = {
  overview: () => openOverview(),
  conversation: openConversationDraft,
  tasks: () => selectTask(null),
  agents: () => {
    selectSquad(null)
    useWindow.setState({ agentProfilesTab: 'profiles' })
  }
}

// Which way the user last moved, so a step with nothing to show is passed over in that direction.
let backward = false

function enter(host: HostKey, from: number | null, to: number): void {
  for (const page of tourRoute(from, to)) ENTER_PAGE[page](host)
}

// Starts at the overview, wherever the user was, as the user guide does.
export function startFeatureTour(host: HostKey): void {
  backward = false
  enter(host, null, 0)
  useFeatureTour.setState({ step: 0, missing: 0 })
}

// Ends on the overview.
export function endFeatureTour(host: HostKey): void {
  const { step } = useFeatureTour.getState()
  if (step === null) return
  useFeatureTour.setState({ step: null, missing: 0 })
  enter(host, step, TOUR_STEPS.length)
}

function show(host: HostKey, index: number): void {
  const { step } = useFeatureTour.getState()
  if (step === null || index < 0) return
  if (index >= TOUR_STEPS.length) return endFeatureTour(host)
  backward = index < step
  const page = tourStep(step)?.page
  // The user may have left the step's page meanwhile: then the next one is opened from the overview.
  if (page && onTourPage(page, useWindow.getState())) enter(host, step, index)
  else {
    openOverview()
    enter(host, null, index)
  }
  useFeatureTour.setState({ step: index })
}

export function nextFeatureTour(host: HostKey): void {
  const { step } = useFeatureTour.getState()
  if (step !== null) show(host, step + 1)
}

export function previousFeatureTour(host: HostKey): void {
  const { step } = useFeatureTour.getState()
  if (step !== null) show(host, step - 1)
}

// The step's target never came on screen: a window too narrow, a page this core does not have.
export function passFeatureTourStep(host: HostKey): void {
  const { step, missing } = useFeatureTour.getState()
  if (step === null) return
  useFeatureTour.setState({ missing: missing + 1 })
  if (missing + 1 >= TOUR_STEPS.length) return endFeatureTour(host)
  // Going back, on past it the same way; before the first step there is nowhere to go but on.
  const to = backward && step > 0 ? step - 1 : step + 1
  show(host, to)
}

export function featureTourTargetFound(): void {
  if (useFeatureTour.getState().missing !== 0) useFeatureTour.setState({ missing: 0 })
}
