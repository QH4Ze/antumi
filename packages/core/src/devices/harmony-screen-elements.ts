import type { DeviceElement } from './driver'

// The screen as uitest describes it (a tree of ArkUI components with their attributes, a web page's
// contents among them), reduced to what someone looking at it would name.

type Node = { attributes: Record<string, unknown>; children: Node[] }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export function layoutTree(value: unknown): Node | null {
  if (!isRecord(value)) return null
  const children = Array.isArray(value.children) ? value.children : []
  return {
    attributes: isRecord(value.attributes) ? value.attributes : {},
    children: children.flatMap((child) => layoutTree(child) ?? [])
  }
}

const ROLES: Record<string, string> = {
  Text: 'text', Span: 'text', RichText: 'text', RichEditor: 'input', TextInput: 'input', TextArea: 'input', SearchField: 'input', Search: 'input',
  Button: 'button', Toggle: 'switch', Switch: 'switch', Checkbox: 'checkbox', Radio: 'radio', Image: 'image', SymbolGlyph: 'image', Slider: 'slider',
  Progress: 'progress', LoadingProgress: 'progress', Select: 'dropdown', Web: 'web', TextClock: 'text',
  // In a web page.
  paragraph: 'text', heading: 'text', staticText: 'text', link: 'link', button: 'button', textField: 'input', textFieldWithComboBox: 'input',
  searchBox: 'input', image: 'image', checkBox: 'checkbox', radioButton: 'radio'
}
const MAX_LABEL = 200
// Not part of any app: the time, the battery.
const STATUS_BAR = 'StatusBarBox'

// Marks for the direction of writing, which cannot be seen, wrap names it did not write itself.
const clean = (text: string) => text.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL)

function read({ attributes }: Node) {
  const get = (name: string) => {
    const value = attributes[name]
    return typeof value === 'string' ? value : ''
  }
  const is = (name: string) => get(name) === 'true'
  const scrolls = is('scrollable')
  const taps = is('clickable') || is('longClickable')
  const role = ROLES[get('type')] ?? (scrolls ? 'list' : is('checkable') ? 'switch' : taps ? 'button' : 'group')
  const [left = 0, top = 0, right = 0, bottom = 0] = (get('bounds').match(/-?\d+/g) ?? []).map(Number)
  const enabled = get('enabled') !== 'false'
  return {
    role, taps, scrolls, enabled, checkable: is('checkable'),
    hidden: get('visible') === 'false',
    bounds: { x: left, y: top, width: right - left, height: bottom - top },
    text: clean(get('text')), description: clean(get('description')), hint: clean(get('hint')), id: get('id') || get('key'),
    interactive: enabled && (taps || scrolls || role === 'input' || role === 'link'),
    states: [
      is('checkable') ? (is('checked') ? 'checked' : 'unchecked') : '', is('selected') ? 'selected' : '',
      // Everything around what has the focus says it has it too.
      role === 'input' && is('focused') ? 'focused' : '', enabled ? '' : 'disabled'
    ].filter(Boolean)
  }
}

// What is written on something that is tapped as a whole, down to the parts that take taps themselves.
function wordsOn(node: Node): { words: string[]; states: string[] } {
  const words: string[] = []
  const states: string[] = []
  for (const child of node.children) {
    const view = read(child)
    if (view.interactive || view.hidden) continue
    const word = view.text || view.description
    if (word && !words.includes(word)) words.push(word)
    if (view.checkable) states.push(...view.states.filter((state) => state.endsWith('checked')))
    const below = wordsOn(child)
    words.push(...below.words.filter((inner) => !words.includes(inner)))
    states.push(...below.states)
  }
  return { words, states }
}

function idIn(node: Node): string {
  const { id } = read(node)
  if (id) return id
  for (const child of node.children) {
    const inner = read(child).interactive ? '' : idIn(child)
    if (inner) return inner
  }
  return ''
}

export function screenElements(root: Node, screen: { width: number; height: number }): DeviceElement[] {
  const elements: DeviceElement[] = []
  const visit = (node: Node, depth: number, spoken: boolean) => {
    const view = read(node)
    if (view.id === STATUS_BAR) return
    const { x, y, width, height } = view.bounds
    const seen = !view.hidden && width > 0 && height > 0 && x < screen.width && y < screen.height && x + width > 0 && y + height > 0
    let inner = spoken && !view.interactive
    let kept = false
    if (seen && !inner) {
      const input = view.role === 'input'
      let label = input ? view.description || view.hint : view.text || view.description
      let value = input ? view.text : view.text && view.description && view.text !== view.description ? view.description : ''
      let states = view.states
      if (view.taps && !input && !view.scrolls && view.role !== 'web') {
        const on = wordsOn(node)
        const words = clean(on.words.filter((word) => !label.includes(word)).join(', '))
        if (!label) label = words
        else value ||= words
        states = [...new Set([...states, ...on.states])]
        inner = true
      }
      // Many buttons are an icon alone; what the app calls it says more than nothing.
      if (!label && view.interactive && !view.scrolls) label = clean(idIn(node))
      if (label || value || (view.interactive && view.role !== 'web')) {
        kept = true
        const left = Math.max(0, x)
        const top = Math.max(0, y)
        elements.push({
          role: view.role, label, ...(value ? { value } : {}),
          bounds: { x: left, y: top, width: Math.min(screen.width, x + width) - left, height: Math.min(screen.height, y + height) - top },
          interactive: view.interactive, depth, ...(states.length ? { states } : {})
        })
      }
    }
    // Inside something that is not shown nothing is; but a container of no size of its own may hold
    // what is.
    if (!view.hidden || !width || !height) for (const child of node.children) visit(child, kept ? depth + 1 : depth, inner)
  }
  visit(root, 0, false)
  return elements
}
