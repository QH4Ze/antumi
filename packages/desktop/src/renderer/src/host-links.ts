import { useCallback, useRef, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import type { HostKey } from '../../shared/backend-location'
import type { CoreState } from './host-store'
import { watchHosts } from './desktop-bridge'
import { coreOf, hostKeys } from './hosts'
import { subscribeCores, useHostKey } from './host-scope'
import { t } from './i18n'

// How main stands with a host, as it last told: `interrupted` was up and is being reached for again,
// `failed` did not start, `off` is one the user does not want connected.
export type HostLink = { key: HostKey; name: string | null; state: 'off' | 'starting' | 'up' | 'interrupted' | 'failed'; sameAs?: HostKey }

export const useHostLinks = create<Partial<Record<HostKey, HostLink>>>()(() => ({}))

export function tellHostLinks(links: readonly HostLink[]): void {
  useHostLinks.setState(Object.fromEntries(links.map((link) => [link.key, link])), true)
}

// Main's word on them, for as long as the window is there.
export const startHostLinks = (): (() => void) => watchHosts(tellHostLinks)

// Where it is reached, in full.
function hostAddress(host: HostKey): string {
  return host === 'local' ? t('HostMark.thisComputer') : host.slice(host.indexOf(':') + 1)
}

// `dev@box.example.com` is known as box; an address of numbers says nothing cut short.
function machine(host: HostKey): string {
  if (!host.startsWith('ssh:')) return hostAddress(host)
  const destination = hostAddress(host)
  const name = destination.slice(destination.lastIndexOf('@') + 1)
  return /^[\d.:[\]]+$/.test(name) ? name : name.split('.')[0] ?? name
}

// What a host goes by where there is little room: the user's name for it, else its machine's, unless
// another host here goes by that too.
export function hostName(host: HostKey): string {
  const named = useHostLinks.getState()[host]?.name
  if (named) return named
  const short = machine(host)
  return hostKeys().some((other) => other !== host && machine(other) === short) ? hostAddress(host) : short
}

// What went wrong, on which machine where there are several.
export const onHost = (host: HostKey | null, text: string): string => host !== null && severalHosts() ? t('HostMark.of', { text, host: hostName(host) }) : text

// A host that said what it has and is out of reach now. Until it answers again its rows and pages are
// what it last said.
export function hostInterrupted(state: CoreState, link: HostLink | undefined): boolean {
  return state.attentionSummaryMode !== null && (state.rpc === null || link?.state === 'interrupted' || gaveUp(link))
}

// Main reaches for it no more until the user has it try again. This machine's core is another matter:
// the window finds it whoever started it.
const gaveUp = (link: HostLink | undefined): boolean => link?.state === 'failed' && link.key !== 'local'

export function useGaveUp(host: HostKey): boolean {
  return useHostLinks((links) => gaveUp(links[host]))
}

// The hosts that have said what they have. One the user switched on and that never answered has no rows
// to be marked.
const listedHosts = (): HostKey[] => hostKeys().filter((host) => coreOf(host).getState().attentionSummaryMode !== null)
const sameKeys = (a: readonly HostKey[], b: readonly HostKey[]) => a.length === b.length && a.every((host, i) => host === b[i])

export function useListedHosts(): readonly HostKey[] {
  const last = useRef<readonly HostKey[]>([])
  const read = () => {
    const next = listedHosts()
    if (!sameKeys(last.current, next)) last.current = next
    return last.current
  }
  return useSyncExternalStore(subscribeCores, read, read)
}

// Whether there is more than one host to tell apart.
export const severalHosts = (): boolean => listedHosts().length > 1

export const useSeveralHosts = (): boolean => useSyncExternalStore(subscribeCores, severalHosts, severalHosts)

function subscribeInterrupted(listener: () => void): () => void {
  const offLinks = useHostLinks.subscribe(listener)
  const offCores = subscribeCores(listener)
  return () => { offLinks(); offCores() }
}
const interruptedKeys = (): string => severalHosts() ? hostKeys().filter((host) => hostInterrupted(coreOf(host).getState(), useHostLinks.getState()[host])).join('\n') : ''

// The hosts out of reach whose rows still stand. With one host the window as a whole says it is.
export function useInterruptedHosts(): (host: HostKey | null) => boolean {
  const keys = useSyncExternalStore(subscribeInterrupted, interruptedKeys, interruptedKeys)
  return useCallback((host) => host !== null && keys.split('\n').includes(host), [keys])
}

// Why nothing can be done on the host around a component now, for its actions to say; null while it
// answers. `blank`: where nothing of what it had is shown.
export function useOutOfReach(blank = false): string | null {
  const host = useHostKey()
  const failed = useGaveUp(host)
  if (!useInterruptedHosts()(host)) return null
  if (blank) return t(failed ? 'HostMark.gaveUpBlank' : 'HostMark.outOfReachBlank', { host: hostName(host) })
  return t(failed ? 'HostMark.gaveUp' : 'HostMark.outOfReach', { host: hostName(host) })
}
