import { describe, expect, it } from 'vitest'
import { screenElements } from './ios-screen-elements'

type Raw = { type: string; frame: { x: number; y: number; width: number; height: number }; AXLabel: string | null; AXValue: string | null; enabled: boolean; children: Raw[] }
const node = (type: string, [x, y, width, height]: [number, number, number, number], label: string | null = null, value: string | null = null, ...children: Raw[]): Raw => (
  { type, frame: { x, y, width, height }, AXLabel: label, AXValue: value, enabled: true, children }
)
const upright = { width: 1206, height: 2622 }
const app = (...children: Raw[]) => [node('Application', [0, 0, 402, 874], 'Probe', null, ...children)]

describe('an iOS screen\'s elements', () => {
  // From an app on iOS 27.
  it('reads them in the screenshot\'s pixels, with what of them can be used', () => {
    expect(screenElements(app(
      node('TextField', [20, 70, 300, 40], null, 'Name here'),
      node('CheckBox', [160, 125, 63, 28], 'Loud', '1'),
      { ...node('Button', [240, 120, 100, 44], 'Off now'), enabled: false },
      node('StaticText', [20, 170, 340, 40], 'Nothing yet'),
      node('GenericElement', [20, 210, 340, 40], 'Pad')
    ), upright)).toEqual({
      ...upright,
      elements: [
        { role: 'input', label: '', value: 'Name here', bounds: { x: 60, y: 210, width: 900, height: 120 }, interactive: true, depth: 0 },
        { role: 'switch', label: 'Loud', bounds: { x: 480, y: 375, width: 189, height: 84 }, interactive: true, depth: 0, states: ['checked'] },
        { role: 'button', label: 'Off now', bounds: { x: 720, y: 360, width: 300, height: 132 }, interactive: false, depth: 0, states: ['disabled'] },
        { role: 'text', label: 'Nothing yet', bounds: { x: 60, y: 510, width: 1020, height: 120 }, interactive: false, depth: 0 },
        { role: 'element', label: 'Pad', bounds: { x: 60, y: 630, width: 1020, height: 120 }, interactive: true, depth: 0 }
      ]
    })
  })

  it('leaves out what only lays out or is off the screen, and cuts what reaches past it', () => {
    const { elements } = screenElements(app(node('Group', [0, 260, 900, 700], null, null,
      node('StaticText', [20, 850, 362, 48], 'Row 11'), node('StaticText', [20, 898, 362, 48], 'Row 12'))), upright)
    expect(elements).toEqual([{ role: 'text', label: 'Row 11', bounds: { x: 60, y: 2550, width: 1086, height: 72 }, interactive: false, depth: 0 }])
  })

  it('measures a screen on its side as it is shown', () => {
    const lying = { width: 2622, height: 1206 }
    const { elements } = screenElements([node('Application', [0, 0, 874, 402], 'Probe', null, node('Button', [20, 120, 120, 44], 'Say hello'))], lying)
    expect(elements[0]?.bounds).toEqual({ x: 60, y: 360, width: 360, height: 132 })
  })

  it('says so when nothing was read', () => {
    for (const tree of [[], null, [{ frame: null, children: [] }]]) expect(() => screenElements(tree, upright)).toThrow('读不到界面元素')
  })
})
