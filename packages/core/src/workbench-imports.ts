import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { ProjectCommand, type Workbench, type WorkbenchImportResult, type WorkbenchPreview, type WorkbenchProject, type WorkbenchSetup } from '@antumi/protocol'
import { gitWorktreeFields, worktreeFieldPath } from './git-workspaces'
import { readProjectConfig, type ProjectConfigStore } from './project-config'
import type { ProjectRegistry } from './project-registry'
import { Rejection } from './rejection'
import type { SessionImports } from './session-imports'
import { gitTopLevel, normalizeRepoPath } from './workspace'
import { workbenchSources, type FoundProject, type FoundWorkbench, type WorkbenchSource } from './workbench-sources'

const LOOKUPS = 8

const isDirectory = async (dir: string) => (await stat(dir).catch(() => null))?.isDirectory() ?? false

async function inBatches<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = []
  for (let offset = 0; offset < items.length; offset += LOOKUPS) done.push(...await Promise.all(items.slice(offset, offset + LOOKUPS).map(work)))
  return done
}

// Brings in what the user kept in another app that runs agents: its projects and their setups.
// What the agents said there is in their own histories, which SessionImports reads.
export class WorkbenchImports {
  constructor(
    private readonly projects: Pick<ProjectRegistry, 'known' | 'adopt'>,
    private readonly configs: Pick<ProjectConfigStore, 'addSetup'>,
    private readonly sessions: Pick<SessionImports, 'listWithin'>,
    private readonly sources: readonly WorkbenchSource[] = workbenchSources()
  ) {}

  async detect(): Promise<Workbench[]> {
    const found = await Promise.all(this.sources.map(async ({ id, name, directory, present }) => await present() ? [{ id, name, directory }] : []))
    return found.flat()
  }

  async preview(id: string): Promise<WorkbenchPreview> {
    const source = this.source(id)
    const { projects, remote, unread } = await this.read(source)
    const known = this.projects.known()
    const described = await inBatches(projects, async (project): Promise<Omit<WorkbenchProject, 'sessions'> & { roots: string[] }> => {
      const present = await isDirectory(project.path)
      return {
        path: project.path, name: project.name,
        status: !present ? 'missing' : known.has(project.path) ? 'added' : 'new',
        setup: present ? await describeSetup(project, source.variables) : null,
        roots: await projectRoots(project.path, present)
      }
    })
    const roots = new Map<string, string>()
    // A project's own folder is its own, though another lists it among its worktrees.
    for (const { path: project, roots: folders } of described) for (const folder of folders.slice(2)) roots.set(folder, project)
    for (const { path: project, roots: folders } of described) for (const folder of folders.slice(0, 2)) roots.set(folder, project)
    const sessions = roots.size > 0 ? await this.sessions.listWithin(roots) : []
    return {
      projects: described.map(({ roots: _roots, ...project }) => ({ ...project, sessions: sessions.filter((session) => session.projectGroupPath === project.path) })),
      remote, unread
    }
  }

  async import(id: string, projects: readonly string[], setups: readonly string[]): Promise<WorkbenchImportResult> {
    const source = this.source(id)
    const found = new Map((await this.read(source)).projects.map((project) => [project.path, project]))
    const named = (paths: readonly string[]) => [...new Set(paths)].map((each) => {
      const project = found.get(each)
      if (!project) throw new Rejection('invalid-params', `${source.name} 里没有这个项目：${each}`)
      return project
    })
    const [adopted, configured] = [named(projects), named(setups)]
    const present: FoundProject[] = []
    for (const project of adopted) if (await isDirectory(project.path)) present.push(project)
    this.projects.adopt(present)
    const result: WorkbenchImportResult = { projects: present.map((project) => project.path), setups: [], failed: [] }
    // One at a time: two projects in one repository share its config.
    for (const { path: project, setup } of configured) {
      try {
        const command = ProjectCommand.safeParse(setup)
        if (!command.success) throw new Error('没有可用的 setup 命令')
        if (!await this.configs.addSetup(project, command.data)) throw new Error('项目已经配置了 setup')
        result.setups.push(project)
      } catch (error) {
        result.failed.push({ path: project, message: error instanceof Error ? error.message : String(error) })
      }
    }
    return result
  }

  private source(id: string): WorkbenchSource {
    const source = this.sources.find((each) => each.id === id)
    if (!source) throw new Rejection('invalid-params', `不认识的工具：${id}`)
    return source
  }

  // Its projects under the paths Antumi would keep them by, each once, the last used first.
  private async read(source: WorkbenchSource): Promise<FoundWorkbench> {
    const found = await source.read()
    const byPath = new Map<string, FoundProject>()
    for (const project of found.projects) {
      if (!path.isAbsolute(project.path)) continue
      const normalized = normalizeRepoPath(project.path)
      const earlier = byPath.get(normalized)
      if (!earlier || earlier.usedAt < project.usedAt) byPath.set(normalized, { ...project, path: normalized, name: project.name || path.basename(normalized), setup: project.setup ?? earlier?.setup ?? null })
    }
    return { ...found, projects: [...byPath.values()].sort((a, b) => b.usedAt - a.usedAt) }
  }
}

// The folders a project's agents may have run in: its own, by the path it is kept under and its
// real one, then its worktrees. Those git still lists though their folder is gone count too.
async function projectRoots(project: string, present: boolean): Promise<string[]> {
  if (!present) return [project]
  const real = await realpath(project).catch(() => project)
  const worktrees = (await gitWorktreeFields(project).catch(() => [])).flatMap((field) => worktreeFieldPath(field) ?? [])
  // A folder inside a repository, or one worktree of it, does not speak for the rest.
  return [project, real, ...(worktrees[0] === real ? worktrees.slice(1) : [])]
}

async function describeSetup({ path: project, setup }: FoundProject, foreign: RegExp): Promise<WorkbenchSetup | null> {
  if (!setup || !await gitTopLevel(project)) return null
  // A broken config is one the user wrote: it is left as it is.
  const configured = await readProjectConfig(project).then((config) => Boolean(config?.config.setup), () => true)
  return {
    command: setup, variables: [...new Set(setup.match(foreign) ?? [])],
    problem: configured ? 'configured' : ProjectCommand.safeParse(setup).success ? null : 'too-long'
  }
}
