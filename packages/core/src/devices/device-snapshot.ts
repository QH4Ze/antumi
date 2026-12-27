import type { DeviceElement, DeviceElements } from './driver'

// The screen as text for an agent, as the browser's snapshot is: one line per element, those it can
// act on with a ref.

export type SnapshotRefs = ReadonlyMap<string, DeviceElement>

const MAX_LINES = 400

function line(element: DeviceElement, ref: string | null): string {
  const parts = [
    `${'  '.repeat(Math.min(element.depth, 20))}- ${element.role}`,
    element.label ? JSON.stringify(element.label) : '',
    ref ? `[ref=${ref}]` : '',
    ...(element.states ?? []).map((state) => `[${state}]`)
  ].filter(Boolean)
  return parts.join(' ') + (element.value ? `: ${JSON.stringify(element.value)}` : '')
}

// Refs go on from `next` rather than start over, so one of an earlier screen is known to be old.
export function describeScreen(screen: DeviceElements, next: number): { text: string; refs: SnapshotRefs; next: number } {
  const refs = new Map<string, DeviceElement>()
  const lines = screen.elements.slice(0, MAX_LINES).map((element) => {
    if (!element.interactive) return line(element, null)
    const ref = `e${next++}`
    refs.set(ref, element)
    return line(element, ref)
  })
  const more = screen.elements.length - lines.length
  if (more > 0) lines.push(`（还有 ${more} 个元素没有列出）`)
  return { text: `屏幕 ${screen.width}×${screen.height}\n${lines.join('\n') || '（没有可读的元素，可以改用截图）'}`, refs, next }
}

// Where the middle of an element is, 0 to 1 across the screen.
export function middleOf({ bounds }: DeviceElement, screen: { width: number; height: number }): { x: number; y: number } {
  return { x: within((bounds.x + bounds.width / 2) / screen.width), y: within((bounds.y + bounds.height / 2) / screen.height) }
}

export const within = (part: number) => Math.min(1, Math.max(0, part))
