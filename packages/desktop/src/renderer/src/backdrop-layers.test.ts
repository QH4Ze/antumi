import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('.', import.meta.url))
const read = (file: string) => readFileSync(root + file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const styles = read('styles.css')

// Under a backdrop --surface and --bg are see-through, so a layer lying over the page needs one of
// the two rules that give it a solid fill back.
const fullWindow = styles.match(/\[data-backdrop-scope='full'\][^{}]*:is\((\.menu, [^{}]*)\)\s*\{\s*background: var\(--surface-float\)/)?.[1] ?? ''
const fromFrame = styles.match(/\[data-backdrop-scope='frame'\][^{}]*:is\(\.sidebar, [^)]*\) :is\(([^{}]*)\),/)?.[1] ?? ''

// Not popups over the page, or solid by a rule of their own.
const APART = new Set([
  '.auto-investigation-history', // a <dialog>
  '.chat-preview-wipe-tag', // a label on a picture
  '.desktop-pet-mini-restore', // the pet's window wears no backdrop
  '.diagram-viewer-minimap', // inside its viewer, a <dialog>
  '.image-viewer', // covers the window
  '.image-viewer-step',
  '.pet-modal', // painted --surface-float
  '.pet-status-badge',
  '.segmented-thumb', // a control in the page
  '.usage-card' // solid by its own rule
])

function floatingLayers(): string[] {
  const rules = new Map<string, string>()
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.css') || file.endsWith('visualization-runtime.css')) continue
    for (const match of read(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = (match[1] ?? '').trim()
      rules.set(selector, (rules.get(selector) ?? '') + match[2])
    }
  }
  return [...rules]
    .filter(([, body]) => /box-shadow:\s*(?!none|inset|0 0 0 )/.test(body))
    .filter(([, body]) => /position:\s*(fixed|absolute)|--shadow-(float|menu|dialog)/.test(body))
    .filter(([, body]) => /(?<![-\w])background(-color)?:[^;]*var\(--(surface|bg)\)/.test(body))
    .flatMap(([selector]) => /^\.[\w-]+$/.test(selector) ? [selector] : [])
}

describe('layers over a backdrop', () => {
  it('are solid over the whole window', () => {
    const named = new Set(fullWindow.split(',').map((part) => part.trim()))
    expect(floatingLayers().filter((layer) => !named.has(layer) && !APART.has(layer))).toEqual([])
  })

  // A <dialog> has no role attribute, so [role='dialog'] does not stand for it.
  it('keep the window’s own surfaces when opened from the see-through frame', () => {
    expect(fromFrame.split(',').map((part) => part.trim())).toEqual(expect.arrayContaining(['.menu', 'dialog', '.conversation-peek']))
  })
})
