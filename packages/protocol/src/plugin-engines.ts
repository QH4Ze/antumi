import { z } from 'zod'
import { PLUGIN_CHECKINS_SINCE } from './plugin-checkins'

// What engines.antumi is matched against: the version of what plugins can use, not the app's own, so
// that however the app is numbered the plugins already out keep loading. Up to 0.23.4 the two were one.
// Anything added for plugins raises the second number; a change that breaks them makes it 1.0.0,
// which their ranges (<1.0.0) keep out. No pre-releases: a beta that adds something raises it too.
export const PLUGIN_INTERFACE_VERSION = '0.27.0'

// What a plugin may declare only when engines.antumi keeps out every Antumi from before it. An older
// one drops the declaration and installs the rest: the plugin works without it unnoticed, and after an
// update its install record no longer matches its manifest. A declaration of that kind added from now
// on gets a line here. since: the first interface version that has it. declared: over the raw contributes, so
// that core can say it in words before the manifest is parsed. The highest since comes first, so that
// meeting the floor one names meets them all.
export type PluginEngineFloor = { id: 'beforeToolMembers' | 'folder' | 'panelWhen' | 'memory' | 'bindsCredential' | 'requiredUnless' | 'checkins' | 'background' | 'afterInbox'; since: string; name: string; declared: (contributes: unknown) => boolean }
const some = (shape: z.ZodType) => (contributes: unknown) => shape.safeParse(contributes).success
const someSetting = (shape: z.ZodType) => some(z.object({ settings: z.array(z.unknown()).refine((settings) => settings.some((setting) => shape.safeParse(setting).success)) }))
export const PLUGIN_ENGINE_FLOORS: readonly PluginEngineFloor[] = [
  { id: 'background', since: '0.27.0', name: 'a process that stays (contributes.background)', declared: some(z.object({ background: z.looseObject({}) })) },
  // An older one would leave members unwatched without a word. Even when false, as bindsCredential.
  { id: 'beforeToolMembers', since: '0.27.0', name: 'a beforeTool that has members', declared: some(z.object({ beforeTool: z.object({ members: z.boolean() }) })) },
  { id: 'afterInbox', since: '0.27.0', name: 'a page after the inbox (contributes.pages afterInbox)', declared: some(z.object({ pages: z.array(z.unknown()).refine((pages) => pages.some((page) => z.object({ afterInbox: z.boolean() }).safeParse(page).success)) })) },
  { id: 'folder', since: '0.26.0', name: 'a setting that has folder', declared: someSetting(z.object({ folder: z.boolean() })) },
  { id: 'panelWhen', since: '0.23.5-beta.1', name: 'a panel that has when', declared: some(z.object({ views: z.array(z.unknown()).refine((views) => views.some((view) => z.object({ when: z.looseObject({}) }).safeParse(view).success)) })) },
  { id: 'memory', since: '0.23.4-beta.4', name: 'a memory store (contributes.memory)', declared: some(z.object({ memory: z.looseObject({}) })) },
  // Even when false: an older Antumi drops the key all the same.
  { id: 'bindsCredential', since: '0.23.4-beta.4', name: 'a setting that has bindsCredential', declared: someSetting(z.object({ bindsCredential: z.boolean() })) },
  { id: 'requiredUnless', since: '0.23.4-beta.4', name: 'a setting that has requiredUnless', declared: someSetting(z.object({ requiredUnless: z.string() })) },
  { id: 'checkins', since: PLUGIN_CHECKINS_SINCE, name: 'check-ins', declared: some(z.object({ checkins: z.array(z.unknown()).min(1) })) }
]

const versionParts = (version: string) => {
  const [, core = '', prerelease] = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version) ?? []
  return { core: core.split('.').map(Number), prerelease: prerelease?.split('.') }
}
// Semver's order, for the one comparison below: the SDK that bundles this carries no semver.
function versionAtLeast(version: string, floor: string): boolean {
  const a = versionParts(version)
  const b = versionParts(floor)
  for (let index = 0; index < 3; index++) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  if (!a.prerelease || !b.prerelease) return !a.prerelease
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index++) {
    const left = a.prerelease[index]
    const right = b.prerelease[index]
    if (left === undefined || right === undefined) return right === undefined
    if (left === right) continue
    const numbers = [/^\d+$/.test(left), /^\d+$/.test(right)]
    if (numbers[0] && numbers[1]) return Number(left) > Number(right)
    return numbers[0] === numbers[1] ? left > right : !numbers[0]
  }
  return true
}
// Whether no Antumi before since fits the range. ^ and ~ let in a pre-release of the version they
// name, so each alternative has to say its lowest version with >=.
export function enginesStartAt(range: string, since: string): boolean {
  return range.split('||').every((alternative) => alternative.trim().split(/\s+/).some((part) => {
    const lowest = /^>=(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(part)?.[1]
    return lowest !== undefined && versionAtLeast(lowest, since)
  }))
}

// The declaration engines.antumi starts too low for, or null.
export function unmetEngineFloor(contributes: unknown, range: string): PluginEngineFloor | null {
  return PLUGIN_ENGINE_FLOORS.find((floor) => floor.declared(contributes) && !enginesStartAt(range, floor.since)) ?? null
}
