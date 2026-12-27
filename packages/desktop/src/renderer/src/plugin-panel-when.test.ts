import { describe, expect, it } from 'vitest'
import { PluginInfo } from '@antumi/protocol'
import { arrived, NO_AUTO_PANELS, panelsAsking, panelWhenHolds, toggledByUser, type AutoPanels, type Dock } from './plugin-panel-when'
import { pluginPanelKind } from './utility-panel-order'

const REVIEW = pluginPanelKind('a.one', 'review')
const CI = pluginPanelKind('b.two', 'ci')
const dock = (order: Dock['order'] = [], patch: Partial<Dock> = {}): Dock => ({ order, maximized: undefined, inspectorOpen: false, ...patch })
const at = (visit: string | null, patch: Partial<AutoPanels> = {}): AutoPanels => ({ ...NO_AUTO_PANELS, visit, ...patch })

describe('a panel\'s condition', () => {
  const pull = { provider: 'github', url: 'https://github.com/o/r/pull/7' }
  const issue = { provider: 'github', url: 'https://github.com/o/r/issues/7' }
  it('holds for an item of a source, of the providers and the type asked for', () => {
    expect(panelWhenHolds({ source: {} }, issue)).toBe(true)
    expect(panelWhenHolds({ source: { providers: ['gitlab', 'github'] } }, issue)).toBe(true)
    expect(panelWhenHolds({ source: { providers: ['gitlab'] } }, issue)).toBe(false)
    expect(panelWhenHolds({ source: { pullRequest: true } }, pull)).toBe(true)
    expect(panelWhenHolds({ source: { pullRequest: true } }, issue)).toBe(false)
    expect(panelWhenHolds({ source: { pullRequest: false } }, pull)).toBe(false)
    expect(panelWhenHolds({ source: { pullRequest: false } }, issue)).toBe(true)
    expect(panelWhenHolds({ source: { providers: ['gitlab'], pullRequest: true } }, pull)).toBe(false)
  })
  it('holds for nothing without a source, a condition, or a kind this version knows', () => {
    expect(panelWhenHolds({ source: {} }, null)).toBe(false)
    expect(panelWhenHolds(undefined, pull)).toBe(false)
    expect(panelWhenHolds({}, pull)).toBe(false)
  })
  it('is asked of the panels enabled plugins offer', () => {
    const plugin = (id: string, enabled: boolean, when?: object) => PluginInfo.parse({
      id, version: '1.0.0', enabled, problem: null, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' },
      views: [{ id: 'review', slot: 'panel', title: 'Review', render: 'declarative', ...(when ? { when } : {}) }]
    })
    expect(panelsAsking([plugin('a.one', true, { source: {} }), plugin('b.two', false, { source: {} }), plugin('c.three', true)], pull)).toEqual([REVIEW])
  })
})

describe('arriving at a task or conversation', () => {
  it('opens what asks to be shown, while there is room', () => {
    expect(arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW] }, dock(['browser']))).toEqual({ autoPanels: at('task:1', { tried: [REVIEW], shown: [REVIEW] }), open: [REVIEW], close: [] })
    expect(arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW, CI] }, dock(['browser'])).open).toEqual([REVIEW])
    expect(arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW] }, dock(['browser', 'terminal']))).toMatchObject({ open: [], close: [], autoPanels: { shown: [] } })
  })
  it('stays out of the way of an inspector or a maximized panel', () => {
    expect(arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW] }, dock([], { inspectorOpen: true })).open).toEqual([])
    // Beside another conversation it would take the room the two need.
    expect(arrived(NO_AUTO_PANELS, { visit: 'conversation:1', asking: [REVIEW], split: true }, dock()).open).toEqual([])
    // One it had opened goes as another conversation is put beside, though that one asks for it too.
    const alone = arrived(NO_AUTO_PANELS, { visit: 'conversation:1', asking: [REVIEW] }, dock()).autoPanels
    expect(arrived(alone, { visit: 'conversation:3', asking: [REVIEW], split: true }, dock([REVIEW]))).toMatchObject({ open: [], close: [REVIEW], autoPanels: { shown: [] } })
    expect(arrived(alone, { visit: 'conversation:1', asking: [REVIEW], split: true }, dock([REVIEW]))).toMatchObject({ open: [], close: [REVIEW] })
    expect(arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW] }, dock(['files'], { maximized: 'files' })).open).toEqual([])
    // One that leaves with this very move is in nobody's way.
    expect(arrived(at('task:1', { shown: [CI] }), { visit: 'task:2', asking: [REVIEW] }, dock([CI], { maximized: CI }))).toMatchObject({ open: [REVIEW], close: [CI] })
  })
  it('keeps its own open where it matches again, and closes it where it does not', () => {
    const before = at('task:1', { tried: [REVIEW], shown: [REVIEW] })
    expect(arrived(before, { visit: 'task:2', asking: [REVIEW] }, dock([REVIEW]))).toMatchObject({ open: [], close: [], autoPanels: { shown: [REVIEW] } })
    expect(arrived(before, { visit: 'task:2', asking: [] }, dock([REVIEW]))).toMatchObject({ open: [], close: [REVIEW], autoPanels: { shown: [] } })
    expect(arrived(before, { visit: null, asking: [] }, dock([REVIEW])).close).toEqual([REVIEW])
  })
  it('makes room for one with the other it closes', () => {
    expect(arrived(at('task:1', { shown: [CI] }), { visit: 'task:2', asking: [REVIEW] }, dock(['browser', CI]))).toMatchObject({ open: [REVIEW], close: [CI] })
  })
  it('leaves a panel the user opened alone', () => {
    const matching = arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW] }, dock([REVIEW]))
    expect(matching).toMatchObject({ open: [], close: [], autoPanels: { shown: [] } })
    expect(arrived(matching.autoPanels, { visit: 'task:2', asking: [] }, dock([REVIEW])).close).toEqual([])
  })
  it('tries each once a visit, and one a newly listed plugin brings', () => {
    const full = arrived(NO_AUTO_PANELS, { visit: 'task:1', asking: [REVIEW] }, dock(['browser', 'terminal'])).autoPanels
    expect(arrived(full, { visit: 'task:1', asking: [REVIEW] }, dock()).open).toEqual([])
    expect(arrived(full, { visit: 'task:1', asking: [REVIEW, CI] }, dock()).open).toEqual([CI])
  })
  it('changes nothing while the plugins are not known', () => {
    const before = at('task:1', { tried: [REVIEW], shown: [REVIEW] })
    expect(arrived(before, { visit: 'task:1', asking: null }, dock([REVIEW]))).toEqual({ autoPanels: before, open: [], close: [] })
  })
})

describe('the user\'s own hand', () => {
  const shown = at('task:1', { tried: [REVIEW], shown: [REVIEW] })
  it('closing one keeps it away from that task alone', () => {
    const closed = toggledByUser(shown, REVIEW, false)
    const elsewhere = arrived(closed, { visit: 'task:2', asking: [REVIEW] }, dock())
    expect(elsewhere.open).toEqual([REVIEW])
    expect(arrived(elsewhere.autoPanels, { visit: 'task:1', asking: [REVIEW] }, dock()).open).toEqual([])
    expect(toggledByUser(closed, REVIEW, false).putAway).toHaveLength(1)
  })
  it('opening it again makes it theirs', () => {
    const theirs = toggledByUser(toggledByUser(shown, REVIEW, false), REVIEW, true)
    expect(arrived(theirs, { visit: 'task:2', asking: [] }, dock([REVIEW])).close).toEqual([])
  })
})
