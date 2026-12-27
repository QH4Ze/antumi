import type { DeviceElement, DeviceElements } from './driver'

// What serve-sim reads of the app in front, as Xcode's accessibility tools name it, into the
// elements an agent is shown.

type Rect = { x: number; y: number; width: number; height: number }

const ROLES: Record<string, string> = {
  StaticText: 'text', TextField: 'input', SecureTextField: 'input', SearchField: 'input', TextArea: 'input', TextView: 'input',
  GenericElement: 'element', Switch: 'switch', CheckBox: 'switch', Toggle: 'switch'
}
// Labelled things that only show something; whatever else has a label and nothing inside may be
// tapped, as apps draw buttons of their own.
const SHOWN_ONLY = new Set(['text', 'image', 'heading', 'group', 'application', 'window', 'progressindicator', 'activityindicator'])
const MAX_ELEMENTS = 1_000
const MAX_VALUE = 500

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const words = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE) : '')

function rect(value: unknown): Rect | null {
  if (!isRecord(value)) return null
  const { x, y, width, height } = value
  return typeof x === 'number' && typeof y === 'number' && typeof width === 'number' && typeof height === 'number' ? { x, y, width, height } : null
}

// The tree's numbers are points, as the screen is turned; `size` is the same screen in pixels.
export function screenElements(tree: unknown, size: { width: number; height: number }): DeviceElements {
  const roots = Array.isArray(tree) ? tree : []
  const whole = rect(isRecord(roots[0]) ? roots[0].frame : null)
  if (!whole || !(whole.width > 0) || !(whole.height > 0)) throw new Error('读不到界面元素，可以改用截图')
  const scale = Math.max(size.width, size.height) / Math.max(whole.width, whole.height)
  const elements: DeviceElement[] = []
  const visit = (node: unknown, depth: number) => {
    if (!isRecord(node) || elements.length >= MAX_ELEMENTS) return
    const children = Array.isArray(node.children) ? node.children : []
    const element = read(node, children.length === 0, depth, scale, size)
    if (element) elements.push(element)
    for (const child of children) visit(child, element ? depth + 1 : depth)
  }
  // The first is the app itself.
  for (const root of roots) for (const child of isRecord(root) && Array.isArray(root.children) ? root.children : []) visit(child, 0)
  return { ...size, elements }
}

function read(node: Record<string, unknown>, leaf: boolean, depth: number, scale: number, size: { width: number; height: number }): DeviceElement | null {
  const frame = rect(node.frame)
  if (!frame || frame.width <= 0 || frame.height <= 0) return null
  // What reaches past the edge is tapped where it shows.
  const left = Math.max(0, Math.round(frame.x * scale))
  const top = Math.max(0, Math.round(frame.y * scale))
  const right = Math.min(size.width, Math.round((frame.x + frame.width) * scale))
  const bottom = Math.min(size.height, Math.round((frame.y + frame.height) * scale))
  if (right <= left || bottom <= top) return null
  const type = typeof node.type === 'string' ? node.type : ''
  const role = ROLES[type] ?? (type.toLowerCase() || 'element')
  const label = words(node.AXLabel)
  const value = words(node.AXValue)
  const enabled = node.enabled !== false
  const interactive = enabled && (role === 'input' || role === 'switch' || role === 'button' || role === 'link' || (leaf && label !== '' && !SHOWN_ONLY.has(role)))
  if (!label && !value && !interactive) return null
  const states = [...(enabled ? [] : ['disabled']), ...(role === 'switch' && value === '1' ? ['checked'] : [])]
  return {
    role, label, ...(value && value !== label && role !== 'switch' ? { value } : {}),
    bounds: { x: left, y: top, width: right - left, height: bottom - top },
    interactive, depth, ...(states.length ? { states } : {})
  }
}
