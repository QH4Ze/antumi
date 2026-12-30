import { useEffect } from 'react'
import type { AgentKind, ExternalSession, Workbench, WorkbenchPreview } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { bringSources, HISTORY, historyProjects, isTicked, pickedProjects, tickSource, workbenchProjects, type BringChoices, type BringProject, type BringSource } from './bring-over'
import { perform, useCore, useHostKey } from './core-store'
import { useExternalSessions, useExternalSessionsWhen } from './external-sessions'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { coreOf } from './hosts'
import { createPerHostStore } from './per-host-store'
import { useProviderProbes } from './provider-probes'
import { canResume, newestFirst, sessionsToResume } from './resumable-sessions'
import { updateSetup } from './setup-controller'

export type BringOutcome = {
  projects: number
  sessions: number
  // Of what came in, what to go on with first.
  recent: ExternalSession[]
  // Setup commands that stayed behind: they are written into the project, so the user asks for each.
  setups: Array<{ name: string; count: number }>
  // Apps that could not be read, and how many sessions did not come in.
  unread: string[]
  missed: number
}
type BringOverState = {
  workbenches: Workbench[] | null
  previews: Record<string, WorkbenchPreview>
  reading: string | null
  open: string | null
  choices: BringChoices
  // The sources as they were when the user said go, those to bring, and which one it is at.
  running: { sources: BringSource[]; ids: string[]; at: number } | null
  outcome: BringOutcome | null
}

// Kept per host rather than in a component: the guide and the overview show the same list, and the
// work goes on when either is closed.
export const useBringOver = createPerHostStore<BringOverState>(() => ({
  workbenches: null, previews: {}, reading: null, open: null, choices: { off: [], projects: {} }, running: null, outcome: null
}))

const detecting = new Set<HostKey>()

// Quietly, as the sessions are looked for: a first visit is no place for an error about another app.
async function detectWorkbenches(host: HostKey): Promise<void> {
  const { rpc } = coreOf(host).getState()
  if (!rpc || detecting.has(host)) return
  detecting.add(host)
  const workbenches = rpc.features.includes('workbench-import') ? await rpc.call('workbenchImports.detect', {}).catch(() => []) : []
  detecting.delete(host)
  useBringOver.of(host).setState({ workbenches })
}

function usableOn(host: HostKey): (agent: AgentKind) => boolean {
  const { environment, modelProviders } = coreOf(host).getState()
  const { disabledAgents } = useHostPreferences.of(host).getState()
  const { probes } = useProviderProbes.of(host).getState()
  return (agent) => canResume(agent, environment, disabledAgents, modelProviders, probes)
}

// What there is to bring to this host; null while it is being looked for, which starts once wanted.
export function useBringSources(wanted: boolean): BringSource[] | null {
  const host = useHostKey()
  const connected = useCore((state) => state.connection === 'connected')
  const environment = useCore((state) => state.environment)
  const providers = useCore((state) => state.modelProviders)
  const disabled = useHostPreferences((state) => state.disabledAgents)
  const handled = useHostPreferences((state) => state.broughtOver)
  const probes = useProviderProbes((state) => state.probes)
  const { workbenches, previews, running } = useBringOver()
  const sessions = useExternalSessionsWhen(wanted)
  const historyAgents = useExternalSessions((state) => state.sources)
  useEffect(() => { if (wanted && connected && workbenches === null) void detectWorkbenches(host) }, [wanted, connected, workbenches, host])
  if (running) return running.sources
  if (!wanted) return []
  return bringSources({ workbenches, previews, sessions, historyAgents, handled, now: Date.now(), usable: (agent) => canResume(agent, environment, disabled, providers, probes) })
}

async function readHistory(host: HostKey): Promise<BringProject[] | null> {
  const result = await perform(host, (rpc) => rpc.call('sessionImports.list', {}))
  if (!result) return null
  useExternalSessions.of(host).setState({ sessions: result.sessions, sources: undefined })
  return historyProjects(result.sessions, usableOn(host))
}

async function readWorkbench(host: HostKey, id: string): Promise<WorkbenchPreview | null> {
  const store = useBringOver.of(host)
  const read = store.getState().previews[id]
  if (read) return read
  const preview = await perform(host, (rpc) => rpc.call('workbenchImports.preview', { id }))
  if (preview) store.setState((state) => ({ previews: { ...state.previews, [id]: preview } }))
  return preview
}

export async function openBringSource(host: HostKey, source: BringSource): Promise<void> {
  const store = useBringOver.of(host)
  if (store.getState().open === source.id) return store.setState({ open: null })
  store.setState({ open: source.id })
  if (source.projects || store.getState().reading === source.id) return
  store.setState({ reading: source.id })
  const preview = source.id === HISTORY ? await readHistory(host) : await readWorkbench(host, source.id)
  store.setState((state) => ({ reading: state.reading === source.id ? null : state.reading, open: !preview && state.open === source.id ? null : state.open }))
}

export function tickBringSource(host: HostKey, source: BringSource, on: boolean): void {
  useBringOver.of(host).setState((state) => ({ choices: tickSource(source, on, state.choices), open: !on && state.open === source.id ? null : state.open }))
}

export function tickBringProject(host: HostKey, project: BringProject, on: boolean): void {
  useBringOver.of(host).setState(({ choices }) => ({ choices: { ...choices, projects: { ...choices.projects, [project.path]: on } } }))
}

// The batch stops at the first session core cannot take, such as one with no messages, so what is
// left goes one by one. Those that came in, naming their conversations.
async function bringSessions(host: HostKey, sessions: readonly ExternalSession[]): Promise<ExternalSession[]> {
  const take = async (batch: readonly ExternalSession[]): Promise<ExternalSession[] | null> => {
    const result = await perform(host, (rpc) => rpc.call('sessionImports.import', { sessions: batch.map(({ agent, sessionId }) => ({ agent, sessionId })) }), () => {})
    return result && batch.flatMap((session, index) => {
      const conversation = result.conversations[index]
      return conversation ? [{ ...session, status: 'imported' as const, conversationId: conversation.id }] : []
    })
  }
  const brought: ExternalSession[] = []
  for (let offset = 0; offset < sessions.length; offset += 20) {
    const batch = sessions.slice(offset, offset + 20)
    const taken = await take(batch)
    if (taken) brought.push(...taken)
    else for (const session of batch) brought.push(...await take([session]) ?? [])
  }
  return brought
}

const keyOf = (session: ExternalSession) => `${session.agent}:${session.sessionId}`

export async function bringOver(host: HostKey, sources: BringSource[]): Promise<void> {
  const store = useBringOver.of(host)
  const { choices, running } = store.getState()
  const chosen = sources.filter((source) => isTicked(source, choices))
  if (running || chosen.length === 0) return
  store.setState({ open: null, running: { sources, ids: chosen.map(({ id }) => id), at: 0 } })
  const usable = usableOn(host)
  const projects = new Set<string>()
  const picked: BringProject[] = []
  const failed = new Set<string>()
  const outcome: BringOutcome = { projects: 0, sessions: 0, recent: [], setups: [], unread: [], missed: 0 }
  for (const [at, source] of chosen.entries()) {
    store.setState({ running: { sources, ids: chosen.map(({ id }) => id), at } })
    let found = source.projects
    if (source.id === HISTORY) {
      found ??= await readHistory(host)
    } else {
      const preview = await readWorkbench(host, source.id)
      found = preview && (preview.projects.length > 0 || preview.unread.length === 0) ? workbenchProjects(preview, usable, Date.now()) : null
    }
    const chosenHere = found && pickedProjects(found, choices)
    const added = chosenHere?.filter((project) => project.isNew && !projects.has(project.path)).map((project) => project.path) ?? []
    const adopted = added.length > 0 ? await perform(host, (rpc) => rpc.call('workbenchImports.import', { id: source.id, projects: added, setups: [] })) : { projects: [] }
    if (!chosenHere || !adopted) {
      failed.add(source.id)
      if (source.name) outcome.unread.push(source.name)
      continue
    }
    adopted.projects.forEach((path) => projects.add(path))
    picked.push(...chosenHere)
    const setups = chosenHere.filter((project) => project.hasSetup).length
    if (source.name && setups > 0) outcome.setups.push({ name: source.name, count: setups })
  }
  // Once every source has been read, as the histories choose among what has not come in yet: brought
  // app by app, they would make up for what an app had just brought. The same project may be in
  // several of them, its sessions with it.
  const sessions = new Map(picked.flatMap((project) => project.sessions).map((session) => [keyOf(session), session]))
  // The oldest first: the sidebar lists by when each came in, and the latest belongs on top.
  const brought = new Map((await bringSessions(host, newestFirst([...sessions.values()]).reverse())).map((session) => [keyOf(session), session]))
  for (const project of picked) if (project.sessions.some((session) => brought.has(keyOf(session)))) projects.add(project.path)
  outcome.projects = projects.size
  outcome.sessions = brought.size
  outcome.missed = sessions.size - brought.size
  outcome.recent = sessionsToResume([...brought.values()])
  // Where nothing could be read the list stays, to try again; the error has been shown.
  if (failed.size === chosen.length) return store.setState({ running: null, previews: {} })
  store.setState({ running: null, previews: {}, outcome })
  useExternalSessions.of(host).setState(({ sessions }) => ({ sessions: sessions?.map((session) => brought.get(keyOf(session)) ?? session) ?? null }))
  // Those left unticked were passed over, not missed: they are not asked about again.
  settle(host, sources.filter(({ id }) => !failed.has(id)))
  updateSetup({ sessionChoice: 'resumed' })
}

function settle(host: HostKey, sources: readonly BringSource[]): void {
  setHostPreference(host, 'broughtOver', [...new Set([...useHostPreferences.of(host).getState().broughtOver, ...sources.map(({ id }) => id)])])
}

export function declineBringOver(host: HostKey, sources: readonly BringSource[]): void {
  settle(host, sources)
  updateSetup({ sessionChoice: 'skip' })
}

export function closeBringOutcome(host: HostKey): void {
  useBringOver.of(host).setState({ outcome: null })
}
