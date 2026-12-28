import type { AgentKind, ExternalSession, Workbench, WorkbenchPreview } from '@antumi/protocol'
import { newestFirst, sessionProjectPath } from './resumable-sessions'

// The agents' own histories, as one source beside the other apps found here.
export const HISTORY = 'history'
// A project's latest sessions tell what is going on in it; the rest stay a click away in settings.
const SESSIONS_PER_PROJECT = 5
const RECENT_MS = 30 * 24 * 60 * 60 * 1000
// Fewer sessions than this in a month is a folder passed through, not a project worked in.
const USUAL_SESSIONS = 3
const FEW_PROJECTS = 3

export type BringProject = {
  path: string
  // null: named as its folder is.
  name: string | null
  // Antumi does not offer it yet, though a session brought from it would add it as well.
  isNew: boolean
  sessions: ExternalSession[]
  hasSetup: boolean
  // Ticked until the user says otherwise.
  usual: boolean
}
// projects: null until the app's own data is read, which waits for the user's word.
export type BringSource = { id: string; name: string | null; agents: AgentKind[]; projects: BringProject[] | null }
// What the user changed of what is ticked. A project left out of one source is left out of all.
export type BringChoices = { off: readonly string[]; projects: Readonly<Record<string, boolean>> }

type Usable = (agent: AgentKind) => boolean

const bringable = (session: ExternalSession, usable: Usable) => session.status === 'new' && session.problem === null && usable(session.agent)

export function historyProjects(sessions: readonly ExternalSession[], usable: Usable): BringProject[] {
  const byProject = new Map<string, ExternalSession[]>()
  for (const session of newestFirst(sessions.filter((each) => bringable(each, usable)))) {
    const members = byProject.get(sessionProjectPath(session))
    if (members) members.push(session)
    else byProject.set(sessionProjectPath(session), [session])
  }
  const found = [...byProject]
  // Core gives a project path only to what is in a git repository.
  const usual = new Set(found.filter(([, members]) => members.length >= USUAL_SESSIONS && members[0]?.projectGroupPath !== undefined).map(([path]) => path))
  if (usual.size === 0) for (const [path] of found.slice(0, FEW_PROJECTS)) usual.add(path)
  return found.map(([path, members]) => ({ path, name: null, isNew: false, sessions: members.slice(0, SESSIONS_PER_PROJECT), hasSetup: false, usual: usual.has(path) }))
}

export function workbenchProjects(preview: WorkbenchPreview, usable: Usable, now: number): BringProject[] {
  return preview.projects.filter((project) => project.status !== 'missing').map((project) => ({
    path: project.path, name: project.name, isNew: project.status === 'new', usual: true,
    sessions: newestFirst(project.sessions.filter((each) => bringable(each, usable) && each.updatedAt >= now - RECENT_MS)).slice(0, SESSIONS_PER_PROJECT),
    hasSetup: project.setup !== null && project.setup.problem === null
  }))
}

// Null while either is still being looked for, so a row never turns up under the user's pointer.
export function bringSources({ workbenches, previews, sessions, historyAgents, handled, usable, now }: {
  workbenches: readonly Workbench[] | null
  previews: Readonly<Record<string, WorkbenchPreview>>
  sessions: readonly ExternalSession[] | null
  historyAgents?: readonly AgentKind[]
  handled: readonly string[]
  usable: Usable
  now: number
}): BringSource[] | null {
  if (!workbenches || !sessions) return null
  const apps = workbenches.map(({ id, name }): BringSource => {
    const preview = previews[id]
    return { id, name, agents: [], projects: preview ? workbenchProjects(preview, usable, now) : null }
  })
  const projects = historyAgents ? null : historyProjects(sessions, usable)
  const agents = historyAgents?.filter(usable) ?? [...new Set(projects?.flatMap((project) => project.sessions.map((session) => session.agent)))]
  return [...apps, ...(agents.length > 0 ? [{ id: HISTORY, name: null, agents, projects }] : [])].filter(({ id }) => !handled.includes(id))
}

export const isPicked = (project: BringProject, choices: BringChoices): boolean => choices.projects[project.path] ?? project.usual
export const pickedProjects = (projects: readonly BringProject[], choices: BringChoices): BringProject[] => projects.filter((project) => isPicked(project, choices))
export const isTicked = (source: BringSource, choices: BringChoices): boolean =>
  !choices.off.includes(source.id) && (source.projects === null || pickedProjects(source.projects, choices).length > 0)

// Ticking a source again whose projects were all unticked brings back those it had at first.
export function tickSource(source: BringSource, on: boolean, choices: BringChoices): BringChoices {
  const off = choices.off.filter((id) => id !== source.id)
  if (!on) return { ...choices, off: [...off, source.id] }
  if (!source.projects || pickedProjects(source.projects, choices).length > 0) return { ...choices, off }
  const own = new Set(source.projects.map((project) => project.path))
  return { off, projects: Object.fromEntries(Object.entries(choices.projects).filter(([path]) => !own.has(path))) }
}
