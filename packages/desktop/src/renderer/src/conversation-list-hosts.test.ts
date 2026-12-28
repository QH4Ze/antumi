import { describe, expect, it } from 'vitest'
import { Conversation } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { arrangePart, listRows, mergeGroups, type ListPreferences, type ListState } from './conversation-list-hosts'

const HOST_A: HostKey = 'local'
const HOST_B: HostKey = 'ssh:empty-box'

const chat = (id: number, project: string) => Conversation.parse({
  id: `${String(id).padStart(8, '0')}-0000-4000-8000-000000000000`,
  title: `会话 ${id}`,
  titleLocked: false,
  agent: 'claude',
  workspacePath: project,
  projectPaths: [project],
  managedWorkspace: false,
  sessionId: null,
  createdAt: id,
  updatedAt: id
})

const stateOf = (conversations: Conversation[]): ListState => ({
  conversations: Object.fromEntries(conversations.map((conversation) => [conversation.id, conversation])),
  discussions: {},
  tasks: {},
  squadRuns: {},
  pullRequests: {},
  agentProfiles: {},
  rpc: null,
  complete: true
})

const prefs = (pinnedProjects: string[] = []): ListPreferences => ({
  pinnedAgentIds: [],
  pinnedProjects,
  conversationSidebarOrder: { projects: [], rows: {}, children: {} },
  projectNames: {}
})

describe('multi-host pinned project order', () => {
  it('keeps the original pinned project order when another empty host is added', () => {
    const view = { by: 'project' as const, sort: 'recent' as const, kinds: 'all' as const, showArchived: false, query: '', several: true }
    const stateA = stateOf([chat(1, '/code/alpha'), chat(2, '/code/zeta'), chat(3, '/code/beta')])
    const emptyB = stateOf([])
    const partA = arrangePart({ state: stateA, preferences: prefs(['/code/zeta', '/code/alpha']), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, view)
    const partB = arrangePart({ state: emptyB, preferences: prefs(), rows: listRows(emptyB, true), current: null, hits: null }, HOST_B, view)

    const single = mergeGroups([partA], view).map((group) => group.project)
    const multi = mergeGroups([partA, partB], view).map((group) => group.project)

    expect(single).toEqual(['/code/zeta', '/code/alpha', '/code/beta'])
    expect(multi).toEqual(['/code/zeta', '/code/alpha', '/code/beta'])
  })
})
