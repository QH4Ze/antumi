import { describe, expect, it } from 'vitest'
import { agentMaybeLost, agentOutdated, agentTold, openedWith, tellsRole, type AgentTold } from './agent-told'

const a = { print: 'a', coordinates: false }
const b = { print: 'b', coordinates: false }
const lead = { print: 'lead', coordinates: true }

describe('what a home\'s session was told of its agent', () => {
  it.each<[string, AgentTold, typeof a, boolean]>([
    ['as it was opened', openedWith(a), a, false],
    ['edited since', openedWith(a), b, true],
    ['told of the edit', agentTold(openedWith(a), b), b, false],
    ['told, then put back', agentTold(openedWith(a), b), a, true],
    ['told and lost', { opened: a, told: b, lost: true }, b, true],
    ['told and lost, then put back as it was opened', { opened: a, told: b, lost: true }, a, true],
    ['told again after losing it', agentTold({ opened: a, told: b, lost: true }, b), b, false]
  ])('%s', (_name, known, now, outdated) => {
    expect(agentOutdated(known, now)).toBe(outdated)
  })

  it.each<[string, AgentTold, boolean]>([
    ['only what it was opened with', openedWith(a), false],
    ['a version said in a message', agentTold(openedWith(a), b), true],
    ['one already lost', { opened: a, told: b, lost: true }, true]
  ])('once its context is cut, may have lost %s', (_name, known, lost) => {
    expect(agentMaybeLost(known).lost).toBe(lost)
  })

  it.each<[string, AgentTold, typeof a, boolean]>([
    ['never coordinated', openedWith(a), b, false],
    ['came to coordinate', openedWith(a), lead, true],
    ['stopped', openedWith(lead), b, true],
    ['coordinates as before, renamed', openedWith(lead), { print: 'x', coordinates: true }, false],
    ['came to coordinate, lost', { opened: a, told: lead, lost: true }, lead, true],
    ['stopped, lost, and was opened coordinating', { opened: lead, told: a, lost: true }, a, true],
    ['never coordinated, lost', { opened: a, told: b, lost: true }, b, false]
  ])('says how it works: %s', (_name, known, now, says) => {
    expect(tellsRole(known, now)).toBe(says)
  })
})
