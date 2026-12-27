import { describe, expect, it } from 'vitest'
import { layoutTree, screenElements } from './harmony-screen-elements'

const screen = { width: 1320, height: 2232 }
type Attributes = Record<string, string>
type Raw = { attributes: Attributes; children: Raw[] }
const node = (type: string, bounds: string, more: Attributes = {}, ...children: Raw[]): Raw => ({ attributes: { type, bounds, enabled: 'true', visible: 'true', clickable: 'false', id: '', text: '', ...more }, children })
const read = (...children: Raw[]) => {
  const root = layoutTree({ attributes: { type: '', bounds: '[0,0][1320,2232]' }, children })
  return root ? screenElements(root, screen) : null
}

describe('a HarmonyOS screen\'s elements', () => {
  // From the settings app of HarmonyOS 7.
  it('gives a row to tap the words on it, and leaves out what only lays out', () => {
    expect(read(node('root', '[0,117][1320,2232]', { focused: 'true' }, node('List', '[48,285][1272,2232]', { scrollable: 'true' },
      node('ListItem', '[0,0][0,0]', { visible: 'false' }, node('Column', '[0,0][0,0]', { visible: 'false' })),
      node('ListItem', '[48,801][1272,1005]', { focused: 'true' }, node('Row', '[60,849][1260,993]', { clickable: 'true', focused: 'true', id: 'wifi_entry' },
        node('Image', '[84,873][180,969]', { id: 'wifi_entry.icon' }), node('Row', '[216,893][408,949]', {}, node('Text', '[216,893][408,949]', { text: 'WLAN' })),
        node('Text', '[1060,897][1187,946]', { text: '已开启' })))
    )))).toEqual([
      { role: 'list', label: '', bounds: { x: 48, y: 285, width: 1224, height: 1947 }, interactive: true, depth: 0 },
      { role: 'button', label: 'WLAN, 已开启', bounds: { x: 60, y: 849, width: 1200, height: 144 }, interactive: true, depth: 1 }
    ])
  })

  it('names an icon to tap by what the app calls it', () => {
    expect(read(node('Row', '[1160,150][1268,252]', { clickable: 'true' }, node('SymbolGlyph', '[1187,174][1241,228]', { id: 'refresh_icon' })))).toMatchObject([{ role: 'button', label: 'refresh_icon' }])
  })

  it('tells a field\'s name from what is in it, and which has the cursor', () => {
    expect(read(node('TextInput', '[300,165][1103,237]', { hint: '搜索或输入网址', text: ' 中文 "引号"\n$HOME', clickable: 'true', focused: 'true', id: 'url_input' }))).toMatchObject([
      { role: 'input', label: '搜索或输入网址', value: '中文 "引号" $HOME', interactive: true, states: ['focused'] }
    ])
  })

  it('shows a web page\'s contents, though they say they are transparent', () => {
    expect(read(node('Web', '[0,117][1320,2004]', { clickable: 'true', id: 'web' }, node('rootWebArea', '[0,285][1320,2004]', { scrollable: 'true', opacity: '0.000000' },
      node('paragraph', '[96,804][1224,959]', { text: '该域名仅用于文档示例', opacity: '0.000000' }), node('link', '[96,1006][300,1060]', { text: '更多' })
    )))?.map(({ role, label, interactive }) => [role, label, interactive])).toEqual([['web', 'web', true], ['list', '', true], ['text', '该域名仅用于文档示例', false], ['link', '更多', true]])
  })

  it('leaves out the status bar, what is hidden and what is off the screen', () => {
    expect(read(
      node('WindowScene', '[0,0][1320,117]', {}, node('__Common__', '[0,0][1320,117]', { id: 'StatusBarBox' }, node('Text', '[98,51][152,104]', { text: '01' }))),
      node('Column', '[0,200][1320,400]', { visible: 'false' }, node('Text', '[0,200][1320,400]', { text: '看不见' })),
      node('Text', '[0,2300][1320,2400]', { text: '在下面' }),
      node('Toggle', '[10,200][100,2400]', { checkable: 'true', checked: 'true', enabled: 'false', text: '\u202a飞行\u202c' })
    )).toEqual([{ role: 'switch', label: '飞行', bounds: { x: 10, y: 200, width: 90, height: 2032 }, interactive: false, depth: 0, states: ['checked', 'disabled'] }])
    expect(layoutTree(null)).toBeNull()
  })
})
