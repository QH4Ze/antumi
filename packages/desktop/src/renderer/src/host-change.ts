import { checkTaskProfile, type AgentKind, type AgentProfile, type ChatCatalog, type ChatImage, type ChatPermissionMode, type DiscussionTextFile, type ProjectChoice, type TaskImage } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { moveImages } from './attachment-images'
import type { Mention, MentionedText, MentionTarget } from './chat-mentions'
import { isHeldPaste, mentionLabel } from './chat-mentions'
import { putAgain } from './composer-files'
import { composerDraft, EMPTY_DRAFT, saveComposerDraft, type ComposerDraft } from './composer-drafts'
import { startupDeadline } from './core-store'
import type { DiscussionDraftSettings, DiscussionMemberDraft } from './discussions'
import { useHostPreferences } from './host-preferences'
import { coreOf } from './hosts'
import { currentInstalledAgents } from './installed-agents'
import { agentLabel } from './labels'
import { providerFor } from './model-provider-choice'
import { recentProjectChoices } from './project-choices'
import type { TextSelection } from './field-selection'

// A form for something new set to another host: what was chosen in it is looked up there, by what it
// is called rather than by what the first host numbers it, and what was attached is put there too.
// Nothing here changes the form left, so one whose change fails stays as it was.

// --- What was chosen ---

type Named = { id: string; name: string }
// The same machine under two names, or settings carried from one to the other, keep the id.
export function counterpart<T extends Named>(wanted: Named | null | undefined, there: readonly T[]): T | null {
  if (!wanted) return null
  return there.find(({ id }) => id === wanted.id) ?? there.find(({ name }) => name === wanted.name) ?? null
}

// key: what a backend says two folders of one repository share, where it says.
export type KnownProject = { path: string; key: string | null }

// found: each kept, by its folder on the host left.
type ProjectsThere = { paths: string[]; missing: string[]; found: ReadonlyMap<string, string> }

// The projects there by the same folder, else of the same repository. Without the first, which the
// agent works in, the others are no use: none are kept, for the user to choose.
export function projectsThere(paths: readonly string[], here: readonly KnownProject[], there: readonly KnownProject[]): ProjectsThere {
  const found = new Map<string, string>()
  for (const path of paths) {
    const key = here.find((project) => project.path === path)?.key
    const same = there.find((project) => project.path === path) ?? (key ? there.find((project) => project.key === key) : undefined)
    if (same) found.set(path, same.path)
  }
  if (!paths[0] || !found.has(paths[0])) return { paths: [], missing: [...paths], found: new Map() }
  return { paths: [...new Set(found.values())], missing: paths.filter((path) => !found.has(path)), found }
}

// A backend older than the key sends none.
function known(choice: ProjectChoice): KnownProject {
  const key: unknown = Reflect.get(choice, 'projectKey')
  return { path: choice.path, key: typeof key === 'string' && key ? key : null }
}

async function projectsOf(host: HostKey): Promise<KnownProject[]> {
  const { rpc, conversations, tasks } = coreOf(host).getState()
  const used = [...Object.values(conversations).flatMap(({ projectPaths }) => projectPaths), ...Object.values(tasks).flatMap(({ repos }) => repos.map(({ path }) => path))]
  const choices = rpc ? await startupDeadline(recentProjectChoices(rpc), 'projects timed out', 5_000).catch(() => []) : []
  const listed = choices.map(known)
  return [...listed, ...[...new Set(used)].filter((path) => !listed.some((project) => project.path === path)).map((path) => ({ path, key: null }))]
}

export async function moveProjects(from: HostKey, to: HostKey, paths: readonly string[]): Promise<ProjectsThere> {
  if (paths.length === 0) return { paths: [], missing: [], found: new Map() }
  const [here, there] = await Promise.all([projectsOf(from), projectsOf(to)])
  return projectsThere(paths, here, there)
}

export type Route = { agent: AgentKind | null; profile: AgentProfile | null; provider: string | null }

// The saved agent, external agent and provider of the same names there, else what that host starts
// with; `profiles` are those the form offers.
export function routeThere(from: HostKey, to: HostKey, wanted: Route, offered: (profile: AgentProfile) => boolean, fallback: AgentKind | null): Route & { changed: boolean } {
  const there = coreOf(to).getState()
  const profile = counterpart(wanted.profile, Object.values(there.agentProfiles).filter(offered))
  if (profile) return { agent: profile.agent, profile, provider: profile.modelProvider ?? null, changed: false }
  const installed = currentInstalledAgents(to)
  const agent = wanted.agent && !installed.includes(wanted.agent) ? fallback ?? installed[0] ?? null : wanted.agent
  const settled = agent ? useHostPreferences.of(to).getState().defaultProviders[agent] ?? null : null
  const named = coreOf(from).getState().modelProviders.find(({ id }) => id === wanted.provider)
  const same = counterpart(wanted.provider ? named ?? { id: wanted.provider, name: wanted.provider } : null, there.modelProviders)
  // An agent's own account is on every host that has the agent.
  const kept = agent === wanted.agent && (wanted.provider === null || providerFor(there.modelProviders, same?.id, agent) !== null)
  return { agent, profile: null, provider: kept ? same?.id ?? null : settled, changed: wanted.profile !== null || agent !== wanted.agent || !kept }
}

export const taskProfile = (profile: AgentProfile): boolean => checkTaskProfile(profile) === null

// What a form set to another host still tells of the change: what was wanted, for what the host turns
// out not to have once its models are in, and what is gone already. Each part goes once the user
// touches what it is about.
export type MovedPicks = {
  from: HostKey
  // The projects that are not there, by name.
  projects: string | null
  // What the route picker showed, and whether it is another already.
  route: { was: string; agent: AgentKind | null; changed: boolean; model: string | null; effort: string | null; tier: string | null; account: boolean } | null
  mode: ChatPermissionMode | null
  // Whether coding rules were picked, which are each host's own, or turned off, which holds anywhere.
  rules: 'picked' | 'off' | null
  worktree: boolean
  branch: string | null
  // What the text named that is not there.
  left: readonly string[]
  // Where the draft is kept, for one that is not the page's own.
  slot?: string
  selection?: TextSelection
}

// A task being written, set to another host: what is not told by the draft itself. The hints are of
// what the other did not have.
export type MovedTask = {
  images: readonly TaskImage[]
  provider: string | null
  expanded: boolean
  createMore: boolean
  projects: string | null
  executor: string | null
  providerWas: string | null
  dependencies: boolean
  // In the field last written in.
  selection?: TextSelection & { field: 'title' | 'details' }
}

export type Executor = { agent: AgentKind | null; squadId: string | null; profileId: string | null }

// Who a task is given to, by the same name there: a team, a saved agent or an external agent. With none
// there it is its external agent alone, else what that host starts with. was: null where it is the same.
export function executorThere(from: HostKey, to: HostKey, { agent, squadId, profileId }: Executor, fallback: AgentKind | null): Executor & { was: string | null } {
  const here = coreOf(from).getState()
  const there = coreOf(to).getState()
  const installed = currentInstalledAgents(to)
  const alone = { agent: agent && (installed.includes(agent) ? agent : fallback), squadId: null, profileId: null }
  const team = squadId ? here.squads[squadId] : undefined
  if (squadId) {
    const same = counterpart(team, Object.values(there.squads).filter((squad) => squad.archivedAt === null))
    return same ? { agent, squadId: same.id, profileId: null, was: null } : { ...alone, was: team?.name ?? '' }
  }
  const profile = profileId ? here.agentProfiles[profileId] : undefined
  if (profileId) {
    const same = counterpart(profile, Object.values(there.agentProfiles).filter(taskProfile))
    return same ? { agent: same.agent, squadId: null, profileId: same.id, was: null } : { ...alone, was: profile?.name ?? '' }
  }
  return { ...alone, was: alone.agent === agent || !agent ? null : agentLabel(agent) }
}

// A group chat's members by the same names there. One whose saved agent, external agent, provider or
// model is not there takes that host's default for it; `changed` says of each, by its key, what it had.
export async function membersThere(from: HostKey, to: HostKey, members: readonly DiscussionMemberDraft[]): Promise<{ members: DiscussionMemberDraft[]; changed: Record<string, string> }> {
  const { rpc, agentProfiles } = coreOf(from).getState()
  const connection = coreOf(to).getState().rpc
  const changed: Record<string, string> = {}
  const catalogs = new Map<string, Promise<ChatCatalog | null>>()
  // One that cannot say what it has in time is taken to have the model: a start says so if not.
  const lacks = async (agent: AgentKind, provider: string | null, model: string) => {
    if (!connection) return false
    const key = `${agent}|${provider ?? ''}`
    const asked = catalogs.get(key) ?? startupDeadline(connection.call('conversations.chatCatalog', { agent, ...(provider ? { modelProvider: provider } : {}) }), 'chat catalog timed out', 10_000).catch(() => null)
    catalogs.set(key, asked)
    const catalog = await asked
    return catalog !== null && catalog.models.length > 0 && !catalog.models.some(({ id }) => id === model)
  }
  const moved = await Promise.all(members.map(async (member): Promise<DiscussionMemberDraft> => {
    const { profileId, modelProvider, model, effort, permissionMode, ...rest } = member
    const profile = profileId ? agentProfiles[profileId] ?? null : null
    const route = routeThere(from, to, { agent: member.agent, profile, provider: modelProvider ?? null }, ({ archivedAt }) => archivedAt === null, null)
    const agent = route.agent ?? member.agent
    const had = profile?.name ?? agentLabel(member.agent)
    if (route.changed || (profileId && !route.profile)) changed[member.key] = had
    const same = agent === member.agent
    const provider = route.profile ? modelProvider && route.provider : route.provider
    const gone = same && model !== undefined && rpc !== null && await lacks(agent, provider ?? null, model)
    if (gone) changed[member.key] = `${had} · ${model}`
    return {
      ...rest, agent,
      ...(route.profile ? { profileId: route.profile.id } : {}),
      ...(provider ? { modelProvider: provider } : {}),
      ...(same && model && !gone ? { model } : {}),
      ...(same && effort && !gone ? { effort } : {}),
      ...(same && permissionMode ? { permissionMode } : {})
    }
  }))
  return { members: moved, changed }
}

// A group chat being set up, on another host: its attachments there, and what was changed.
export type MovedDiscussion = {
  settings: DiscussionDraftSettings
  changed: Readonly<Record<string, string>>
  projects: string | null
  attachments: { images: readonly ChatImage[]; files: readonly DiscussionTextFile[]; held: ReadonlyMap<string, File> }
  selection?: TextSelection
}

// --- What was written and attached ---

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`)

// The text as it was, with what it mentions found there: a file of a project that is there too, one
// dropped on the window put there as well, a conversation, saved agent or team of the same name. What
// is not there stays in the text by name alone; `left` says which.
export async function moveText(from: HostKey, to: HostKey, value: MentionedText, projects: ReadonlyMap<string, string>): Promise<{ value: MentionedText; left: string[] }> {
  const there = coreOf(to).getState()
  const find = async (target: MentionTarget): Promise<MentionTarget | null> => {
    switch (target.kind) {
      case 'conversation': return there.conversations[target.id] ? target : null
      case 'agent': case 'squad': {
        const list: Named[] = Object.values(target.kind === 'agent' ? there.agentProfiles : there.squads)
        const same = counterpart(target, list)
        return same && { kind: target.kind, id: same.id, name: same.name }
      }
      default: {
        if (isHeldPaste(target)) return target
        const root = [...projects].find(([path]) => under(target.path, path))
        if (root) return { ...target, path: root[1] + target.path.slice(root[0].length) }
        const path = target.kind === 'project' ? null : await putAgain(from, to, target.path)
        return path === null ? null : { ...target, path, relative: null }
      }
    }
  }
  const found = await Promise.all(value.mentions.map(async (mention) => ({ mention, target: await find(mention.target) })))
  const mentions: Mention[] = found.flatMap(({ mention, target }) => target ? [{ ...mention, target }] : [])
  return { value: { text: value.text, mentions }, left: found.flatMap(({ mention, target }) => target ? [] : [mentionLabel(mention.target)]) }
}

// The new conversation page's text and images put on another host. Null where an image did not get
// there: what was attached is never left behind silently.
export async function moveDraft(from: HostKey, to: HostKey, draft: ComposerDraft, projects: ReadonlyMap<string, string>): Promise<{ draft: ComposerDraft; left: string[] } | null> {
  const images = await moveChatImages(from, to, draft.images)
  if (!images) return null
  const { value, left } = await moveText(from, to, draft, projects)
  const quotes = draft.quotes?.map((quote) => {
    const image = quote.image && images[draft.images.findIndex(({ id }) => id === quote.image)]?.id
    return image ? { ...quote, image } : quote
  })
  return { draft: { ...value, images, ...(quotes?.length ? { quotes } : {}) }, left }
}

export async function moveChatImages(from: HostKey, to: HostKey, images: readonly ChatImage[]): Promise<ChatImage[] | null> {
  const moved = await moveImages(from, to, images.map((image) => ({ ...image, name: '' })))
  return moved && moved.map(({ id, width, height }) => ({ id, width, height }))
}

export const moveTaskImages = (from: HostKey, to: HostKey, images: readonly TaskImage[]): Promise<TaskImage[] | null> => moveImages(from, to, images)

// Each host keeps one unfinished new conversation. Where the other has one too, the two change places,
// so what was typed on either is still there, each with its own images. With nothing written on the one
// left there is nothing to take along, and the other's stays where it is. What the host then holds;
// null where that one could not be moved, or the page asking was left (`still`) meanwhile.
export async function swapDrafts(from: { host: HostKey; slot: string | null }, to: { host: HostKey; slot: string | null }, moved: ComposerDraft, still: () => boolean = () => true): Promise<ComposerDraft | null> {
  const waiting = composerDraft(to.slot)
  if (isEmpty(moved)) return waiting
  const back = isEmpty(waiting) ? { draft: EMPTY_DRAFT } : await moveDraft(to.host, from.host, waiting, new Map())
  if (!back || !still()) return null
  saveComposerDraft(from.slot, back.draft)
  saveComposerDraft(to.slot, moved)
  return moved
}

const isEmpty = ({ text, images, quotes }: ComposerDraft) => !text && images.length === 0 && !quotes?.length
