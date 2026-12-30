import { OVERVIEW_WINDOW_HASH } from '../../shared/overview-window'

// Whether this page is the overview in a window of its own.
export const inOverviewWindow = (): boolean => typeof location !== 'undefined' && location.hash === `#${OVERVIEW_WINDOW_HASH}`
