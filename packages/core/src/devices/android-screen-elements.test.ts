import { describe, expect, it } from 'vitest'
import { screenElements } from './android-screen-elements'

const screen = { width: 1080, height: 2400 }
const node = (attributes: Record<string, string | boolean>, ...children: string[]) => {
  const all = { bounds: '[0,0][100,100]', enabled: true, ...attributes }
  return `<node ${Object.entries(all).map(([name, value]) => `${name}="${value}"`).join(' ')}>${children.join('')}</node>`
}
const read = (...nodes: string[]) => screenElements(`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${nodes.join('')}</hierarchy>`, screen)
const text = (value: string, more = {}) => node({ class: 'android.widget.TextView', text: value, ...more })

describe('an Android screen\'s elements', () => {
  it('gives a row to tap the words on it, and leaves out what only lays out', () => {
    const elements = read(node({ class: 'android.widget.FrameLayout' }, node(
      { class: 'androidx.recyclerview.widget.RecyclerView', scrollable: true, bounds: '[0,100][1080,2400]' },
      node({ class: 'android.widget.LinearLayout', clickable: true, bounds: '[0,100][1080,300]' }, node({ class: 'android.widget.LinearLayout' }, text('网络'), text('WLAN')))
    )))
    expect(elements).toEqual([
      { role: 'list', label: '', bounds: { x: 0, y: 100, width: 1080, height: 2300 }, interactive: true, depth: 0 },
      { role: 'button', label: '网络, WLAN', bounds: { x: 0, y: 100, width: 1080, height: 200 }, interactive: true, depth: 1 }
    ])
  })

  it('keeps what takes taps of its own inside such a row, and says what is on', () => {
    const elements = read(node({ class: 'android.view.View', clickable: true }, text('密码'), node({ class: 'android.widget.Switch', checkable: true, checked: true, clickable: true, 'content-desc': '显示' })))
    expect(elements.map(({ role, label, states, depth }) => ({ role, label, states, depth }))).toEqual([
      { role: 'button', label: '密码', states: undefined, depth: 0 }, { role: 'switch', label: '显示', states: ['checked'], depth: 1 }
    ])
    expect(read(node({ class: 'android.view.View', clickable: true }, text('飞行模式'), node({ class: 'android.widget.Switch', checkable: true })))[0]).toMatchObject({ label: '飞行模式', states: ['unchecked'] })
  })

  it('tells a field\'s name from what is in it', () => {
    const field = { class: 'android.widget.EditText', hint: '搜索', focused: true }
    expect(read(node({ ...field, text: '搜索' }))[0]).toMatchObject({ role: 'input', label: '搜索', interactive: true, states: ['focused'] })
    expect(read(node({ ...field, text: '搜索' }))[0]?.value).toBeUndefined()
    expect(read(node({ ...field, text: 'a &lt;b&gt; &quot;c&quot; &#20013;&#10;' }))[0]).toMatchObject({ label: '搜索', value: 'a <b> "c" 中' })
  })

  it('reads a value with quotes in it, which comes between single ones', () => {
    expect(screenElements(`<hierarchy><node class="android.widget.EditText" text='a "b" &apos;c&apos;' bounds="[0,0][9,9]"><node class="android.widget.TextView" text="x" bounds="[0,0][9,9]" /></node></hierarchy>`, screen))
      .toMatchObject([{ role: 'input', value: 'a "b" \'c\'' }, { label: 'x', depth: 1 }])
  })

  it('names an icon without words by its id, and a disabled one takes no taps', () => {
    expect(read(node({ class: 'android.widget.ImageButton', clickable: true, 'resource-id': 'com.x:id/search_button' }))[0]).toMatchObject({ role: 'button', label: 'search_button' })
    expect(read(node({ class: 'android.widget.Button', clickable: true, text: '保存', enabled: false }))[0]).toMatchObject({ interactive: false, states: ['disabled'] })
  })

  it('leaves out what is off the screen and cuts what is partly on it', () => {
    expect(read(text('gone', { bounds: '[0,2400][1080,2500]' }), text('flat', { bounds: '[0,10][0,20]' }))).toEqual([])
    expect(read(text('half', { bounds: '[-100,2300][500,2600]' }))[0]?.bounds).toEqual({ x: 0, y: 2300, width: 500, height: 100 })
  })

  it('reads what is no screen as nothing', () => {
    expect(screenElements('ERROR: could not get idle state.', screen)).toEqual([])
    expect(screenElements('<hierarchy><node text="cut', screen)).toEqual([])
  })
})
