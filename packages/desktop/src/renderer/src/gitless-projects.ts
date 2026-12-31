import { create } from 'zustand'
import type { ProjectHead } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'

type Owner = { kind: 'task' | 'conversation'; id: string }
const ownerKey = (host: HostKey, owner: Owner) => `${host}\0${owner.kind}\0${owner.id}`

// The projects git reads nothing in, by whose they are: kept from what the branch chip asks anyway,
// so that each turn's changes need no call of their own. Nothing is known until the chip has asked.
const useGitless = create<{ projects: Readonly<Record<string, readonly string[]>> }>()(() => ({ projects: {} }))

export function noteProjectHeads(host: HostKey, owner: Owner, heads: readonly ProjectHead[]): void {
  const key = ownerKey(host, owner)
  const found = heads.filter((head) => head.branch === null).map((head) => head.path)
  const { projects } = useGitless.getState()
  const known = projects[key] ?? []
  if (known.length === found.length && known.every((path, index) => path === found[index])) return
  const { [key]: _old, ...rest } = projects
  useGitless.setState({ projects: found.length > 0 ? { ...rest, [key]: found } : rest })
}

export const gitlessProjects = (host: HostKey, owner: Owner): readonly string[] | undefined => useGitless.getState().projects[ownerKey(host, owner)]

export function useGitlessProjects(host: HostKey, owner: Owner | null): readonly string[] | undefined {
  return useGitless((state) => owner ? state.projects[ownerKey(host, owner)] : undefined)
}
