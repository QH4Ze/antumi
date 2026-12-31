import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AGENT_KINDS, agentDescriptor, type ConnectorInfo } from '@antumi/protocol'
import { CONNECTOR, connectorIcon, connectorsRevision, setConnectors } from '../entry/src/main/ets/model/connectors'
import { agentName, parseCachedConversation, parseConversation, where } from '../entry/src/main/ets/model/conversation'
import { modeDescription, modeName } from '../entry/src/main/ets/model/chat-text'
import { readyAgents, startModes } from '../entry/src/main/ets/model/start'
import { useResourceWords } from './words'

// The agents the user connected, named by the Android app's rule (its labels.test.ts).

beforeAll(() => useResourceWords())
afterEach(() => {
  setConnectors(null)
})

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const alpha: ConnectorInfo = { id: 'alpha', label: 'Alpha', icon: PNG, found: true }
const beta: ConnectorInfo = { id: 'beta', label: 'Beta', icon: 'data:image/svg+xml;base64,PHN2Zy8+', found: true }

function known(...connectors: ConnectorInfo[]): boolean {
  return setConnectors(JSON.parse(JSON.stringify({ checks: [], connectors })))
}

describe('an agent the user connected', () => {
  it('is the one kind protocol gives several backends', () => {
    expect(AGENT_KINDS.filter((agent) => agentDescriptor(agent).dynamicBackends)).toEqual([CONNECTOR])
  })

  it('goes by the name of the one its conversation recorded', () => {
    known(alpha, beta)
    expect(agentName(CONNECTOR, 'beta')).toBe('Beta')
    const conversation = parseConversation({ id: 'c', agent: CONNECTOR, backend: 'alpha', projectPaths: ['/work/web'] })!
    expect(where(conversation)).toBe('Alpha · web')
    expect(parseCachedConversation(JSON.parse(JSON.stringify(conversation)))!.backend).toBe('alpha')
  })

  it('never takes the name of the one left once its own is removed', () => {
    known(beta)
    expect(agentName(CONNECTOR, 'alpha')).toBe(agentDescriptor('connector').label)
  })

  it('goes by the only one there is where none is recorded, else by its kind', () => {
    known(beta)
    expect(agentName(CONNECTOR)).toBe('Beta')
    known(alpha, beta)
    expect(agentName(CONNECTOR)).toBe(agentDescriptor('connector').label)
  })

  it('leaves the other agents their own names and marks', () => {
    known(alpha)
    expect(agentName('codex', 'alpha')).toBe('Codex')
    expect(connectorIcon('codex', 'alpha')).toBe('')
  })

  it('draws its own picture, but keeps the kind\'s mark for an SVG', () => {
    known(alpha, beta)
    expect(connectorIcon(CONNECTOR, 'alpha')).toBe(PNG)
    expect(connectorIcon(CONNECTOR, 'beta')).toBe('')
  })

  it('counts only a real change', () => {
    expect(known(alpha)).toBe(true)
    const revision = connectorsRevision()
    expect(known(alpha)).toBe(false)
    expect(connectorsRevision()).toBe(revision)
  })

  it('is offered once the computer has one, starting only on its own settings', () => {
    expect(readyAgents({ checks: [{ tool: CONNECTOR, status: 'ok', signedIn: null }] }, [])).toEqual([CONNECTOR])
    expect(readyAgents({ checks: [{ tool: CONNECTOR, status: 'missing', signedIn: null }] }, [])).toEqual([])
    expect(startModes(CONNECTOR, null)).toEqual(agentDescriptor('connector').startModes)
  })

  it('has words for the modes it may report', () => {
    const { modes, mappedModes } = agentDescriptor('connector')
    for (const [mode, { label, description }] of Object.entries({ ...modes, ...mappedModes })) {
      expect(modeName(CONNECTOR, mode), mode).toBe(label)
      expect(modeDescription(CONNECTOR, mode), mode).toBe(description)
    }
  })
})
