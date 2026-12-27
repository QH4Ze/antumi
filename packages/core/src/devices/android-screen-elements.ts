import type { DeviceElement } from './driver'

// The screen as uiautomator writes it down (XML, one <node> per view), reduced to what someone
// looking at it would name: containers that say nothing are left out, and a row to tap takes the
// words written on it.

type Node = { attributes: Map<string, string>; children: Node[] }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }

function decode(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole
    const code = hex ? parseInt(hex, 16) : Number(decimal)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

// A value with a double quote in it is written between single ones.
const TAG = /<(\/?)([A-Za-z][\w.-]*)((?:\s+[\w:.-]+=(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g
const ATTRIBUTE = /([\w:.-]+)=(?:"([^"]*)"|'([^']*)')/g

export function parseHierarchy(xml: string): Node {
  const root: Node = { attributes: new Map(), children: [] }
  const open = [root]
  for (const [, closing, tag, attributes = '', alone] of xml.matchAll(TAG)) {
    if (tag !== 'node') continue
    if (closing) {
      if (open.length > 1) open.pop()
      continue
    }
    const node: Node = { attributes: new Map([...attributes.matchAll(ATTRIBUTE)].map(([, name = '', value, quoted]) => [name, decode(value ?? quoted ?? '')])), children: [] }
    open.at(-1)?.children.push(node)
    if (!alone) open.push(node)
  }
  return root
}

const ROLES: Record<string, string> = {
  Button: 'button', ImageButton: 'button', FloatingActionButton: 'button', TextView: 'text', CheckedTextView: 'text', EditText: 'input',
  AutoCompleteTextView: 'input', MultiAutoCompleteTextView: 'input', Switch: 'switch', ToggleButton: 'switch', CheckBox: 'checkbox',
  RadioButton: 'radio', ImageView: 'image', SeekBar: 'slider', ProgressBar: 'progress', Spinner: 'dropdown', WebView: 'web',
  RecyclerView: 'list', ListView: 'list', GridView: 'list', ScrollView: 'list', HorizontalScrollView: 'list', NestedScrollView: 'list', ViewPager: 'list'
}
const MAX_LABEL = 200

const clean = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL)

function read(node: Node) {
  const get = (name: string) => node.attributes.get(name) ?? ''
  const is = (name: string) => get(name) === 'true'
  const type = get('class').split('.').at(-1) ?? ''
  const scrolls = is('scrollable')
  const taps = is('clickable') || is('long-clickable')
  const role = ROLES[type] ?? (scrolls ? 'list' : is('checkable') ? 'switch' : taps ? 'button' : 'group')
  const [left = 0, top = 0, right = 0, bottom = 0] = (get('bounds').match(/-?\d+/g) ?? []).map(Number)
  const enabled = get('enabled') !== 'false'
  return {
    role, taps, scrolls, enabled, checkable: is('checkable'),
    bounds: { x: left, y: top, width: right - left, height: bottom - top },
    text: clean(get('text')), description: clean(get('content-desc')), hint: clean(get('hint')),
    id: get('resource-id').split('/').at(-1) ?? '',
    interactive: enabled && (taps || scrolls || role === 'input'),
    states: [
      is('checkable') ? (is('checked') ? 'checked' : 'unchecked') : '', is('selected') ? 'selected' : '',
      is('focused') ? 'focused' : '', enabled ? '' : 'disabled', is('password') ? 'password' : ''
    ].filter(Boolean)
  }
}

// What is written on a view that is tapped as a whole, down to the parts that take taps themselves.
function wordsOn(node: Node): { words: string[]; states: string[] } {
  const words: string[] = []
  const states: string[] = []
  for (const child of node.children) {
    const view = read(child)
    if (view.interactive) continue
    const word = view.text || view.description
    if (word && !words.includes(word)) words.push(word)
    if (view.checkable) states.push(...view.states.filter((state) => state.endsWith('checked')))
    const below = wordsOn(child)
    words.push(...below.words.filter((inner) => !words.includes(inner)))
    states.push(...below.states)
  }
  return { words, states }
}

export function screenElements(xml: string, screen: { width: number; height: number }): DeviceElement[] {
  const elements: DeviceElement[] = []
  const visit = (node: Node, depth: number, spoken: boolean) => {
    const view = read(node)
    const { x, y, width, height } = view.bounds
    const seen = width > 0 && height > 0 && x < screen.width && y < screen.height && x + width > 0 && y + height > 0
    let inner = spoken && !view.interactive
    let kept = false
    if (seen && !inner) {
      const input = view.role === 'input'
      let label = input ? view.description || view.hint : view.text || view.description
      let value = input ? (view.text === view.hint ? '' : view.text) : view.text && view.description && view.text !== view.description ? view.description : ''
      let states = view.states
      if (view.taps && !input && !view.scrolls) {
        const on = wordsOn(node)
        const words = clean(on.words.filter((word) => !label.includes(word)).join(', '))
        if (!label) label = words
        else value ||= words
        states = [...new Set([...states, ...on.states])]
        inner = true
      }
      if (!label && view.interactive && !view.scrolls) label = view.id
      if (label || value || view.interactive) {
        kept = true
        const left = Math.max(0, x)
        const top = Math.max(0, y)
        elements.push({
          role: view.role, label, ...(value ? { value } : {}),
          // What of it can be seen: its middle is where it is tapped.
          bounds: { x: left, y: top, width: Math.min(screen.width, x + width) - left, height: Math.min(screen.height, y + height) - top },
          interactive: view.interactive, depth, ...(states.length ? { states } : {})
        })
      }
    }
    for (const child of node.children) visit(child, kept ? depth + 1 : depth, inner)
  }
  parseHierarchy(xml).children.forEach((node) => visit(node, 0, false))
  return elements
}
