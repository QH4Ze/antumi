import { describe, expect, it } from 'vitest'
import { agentPageSection, agentPageSections, type AgentPageSupport } from './agent-page-sections'

const all: AgentPageSupport = { home: true, work: true, routines: true, channels: true, memory: true }
const every = ['work', 'home', 'routines', 'memory', 'config', 'channels'] as const

describe('agentPageSections', () => {
  it.each([
    ['every section this core and agent support, work first', all, every],
    ['none of an ability this core lacks', { ...all, home: false, routines: false }, ['work', 'memory', 'config', 'channels']],
    ['no memory where it is not kept', { ...all, memory: false }, ['work', 'home', 'routines', 'config', 'channels']],
    ['configuration alone on a core with none of them', { home: false, work: false, routines: false, channels: false, memory: false }, ['config']]
  ] as const)('%s', (_name, support, sections) => {
    expect(agentPageSections(support)).toEqual(sections)
  })
})

describe('agentPageSection', () => {
  it('opens work by default and respects links to individual sections', () => {
    expect(agentPageSection(every, null)).toBe('work')
    for (const section of every) expect(agentPageSection(every, section)).toBe(section)
  })

  it('falls back to a supported section on older hosts', () => {
    expect(agentPageSection(['config', 'home'], null)).toBe('config')
    expect(agentPageSection(['config', 'home'], 'work')).toBe('config')
    expect(agentPageSection(['work', 'config'], 'memory')).toBe('work')
  })
})
