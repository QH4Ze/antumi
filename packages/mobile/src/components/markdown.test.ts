import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { openURL, setStringAsync, useState } = vi.hoisted(() => ({
  useState: vi.fn<(initial: unknown) => unknown>(),
  setStringAsync: vi.fn<(text: string) => Promise<boolean>>(),
  openURL: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve())
}))

vi.mock('react-native', () => ({
  Linking: { openURL },
  Platform: { OS: 'android' },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: <T>(styles: T): T => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View',
  useColorScheme: () => 'light'
}))

vi.mock('react-native-svg', () => ({ SvgXml: 'SvgXml' }))
vi.mock('expo-clipboard', () => ({ setStringAsync }))
vi.mock('lucide-react-native', () => ({ Check: 'Check', Copy: 'Copy', Square: 'Square', SquareCheck: 'SquareCheck' }))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, useMemo: <T>(factory: () => T) => factory(), useState, useEffect: vi.fn() }
})

// Called outside a render, where the palette store's hook cannot run.
vi.mock('../theme', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../theme')>()
  return { ...actual, useTheme: () => actual.PALETTES.terracotta.light }
})

import { Markdown } from './markdown'
import { t } from '../i18n'
import { useTheme } from '../theme'

interface ElementProps {
  children?: ReactNode
  onPress?: () => void | Promise<void>
  accessibilityRole?: string
  selectable?: boolean
  horizontal?: boolean
  style?: unknown
}

function collectElements(node: ReactNode, out: ReactElement<ElementProps>[] = []): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out)
  } else if (isValidElement<ElementProps>(node)) {
    out.push(node)
    collectElements(node.props.children, out)
  }
  return out
}

function textContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContent).join('')
  if (isValidElement<ElementProps>(node)) return textContent(node.props.children)
  return ''
}

function hasFontWeightBold(style: unknown): boolean {
  if (Array.isArray(style)) return style.some(hasFontWeightBold)
  return Boolean(style && typeof style === 'object' && 'fontWeight' in style && style.fontWeight === '700')
}

function hasAccentColor(style: unknown): boolean {
  if (Array.isArray(style)) return style.some(hasAccentColor)
  return Boolean(style && typeof style === 'object' && 'color' in style && style.color === useTheme().accent)
}

describe('Markdown component link filtering', () => {
  beforeEach(() => {
    openURL.mockClear()
  })

  it('opens only web pages and Obsidian notes, and draws other links as plain text', () => {
    const source = [
      'Visit [docs](HTTPS://EXAMPLE.COM/Guide), [**call**](tel:10086), [script](javascript:alert(1)), [local](file:///etc/passwd), [entity](&#106;avascript:alert(1)), <tel:10086>, and <https://antumi.app>.',
      '',
      '> Quote with [intent](intent://open), [site](http://localhost:3000) and [note](obsidian://open?vault=notes)',
      '',
      '| Col | Link |',
      '| --- | --- |',
      '| bad | [mail](mailto:a@b.com) |',
      '| ok | [repo](https://github.com/flyhero/antumi) |'
    ].join('\n')

    const tree = Markdown({ text: source })
    const elements = collectElements(tree)
    const clickable = elements.filter((el) => typeof el.props.onPress === 'function')

    expect(clickable.map((el) => textContent(el))).toEqual([
      'docs',
      'https://antumi.app',
      'site',
      'note',
      'repo'
    ])
    for (const el of clickable) {
      expect(hasAccentColor(el.props.style)).toBe(true)
      el.props.onPress?.()
    }
    expect(openURL.mock.calls.map(([url]) => url)).toEqual([
      'https://EXAMPLE.COM/Guide',
      'https://antumi.app',
      'http://localhost:3000',
      'obsidian://open?vault=notes',
      'https://github.com/flyhero/antumi'
    ])

    // Downgraded links keep their label and nested styling, without accent color or onPress.
    const fullText = textContent(tree)
    expect(fullText).toContain('call')
    expect(fullText).toContain('script')
    expect(fullText).toContain('local')
    expect(fullText).toContain('intent')
    expect(fullText).toContain('mail')
    const boldCall = elements.find((el) => textContent(el) === 'call' && hasFontWeightBold(el.props.style))
    expect(boldCall).toBeDefined()
    expect(boldCall?.props.onPress).toBeUndefined()
    const downgradedCallWrapper = elements.find((el) => textContent(el) === 'call' && el !== boldCall)
    expect(downgradedCallWrapper?.props.onPress).toBeUndefined()
    expect(hasAccentColor(downgradedCallWrapper?.props.style)).toBe(false)
  })
})

it('draws HTML line breaks in table cells as native line breaks', () => {
  const tree = Markdown({ text: '| Steps |\n| --- |\n| First<br>Second<br />Third |' })
  expect(textContent(tree)).toContain('First\nSecond\nThird')
})

// Keep hook state by the keys Markdown gives its blocks across successive renders.
function markdownFences() {
  const states = new Map<string, unknown[]>()
  return (text: string, index = 0) => {
    const block = collectElements(Markdown({ text })).filter((el) => 'code' in el.props)[index]
    if (!block?.key || typeof block.type !== 'function') throw new Error('Missing code block')
    const state = states.get(block.key) ?? []
    states.set(block.key, state)
    let slot = 0
    useState.mockImplementation((initial) => {
      const i = slot++
      if (!(i in state)) state[i] = initial
      return [state[i], (next: unknown) => { state[i] = typeof next === 'function' ? next(state[i]) : next }]
    })
    const tree = Reflect.apply(block.type, null, [block.props])
    const elements = collectElements(tree)
    const wrap = elements.find((el) => el.props.accessibilityRole === 'checkbox')
    const copy = elements.find((el) => el.props.accessibilityRole === 'button')
    if (!wrap?.props.onPress || !copy?.props.onPress) throw new Error('Missing code controls')
    return {
      tree, wrap, copy, toggle: wrap.props.onPress, write: copy.props.onPress,
      scroll: elements.find((el) => el.props.horizontal),
      content: elements.find((el) => el.props.selectable)
    }
  }
}

describe('mobile Markdown fences', () => {
  const draft = '  Zoë 👋 世界\n\n\t&lt;raw&gt;  \n' + 'x'.repeat(480) + '\n'
  const partial = '~~~text\n  Zoë'
  const source = ['~~~text', draft, '~~~', '```', draft, '```'].join('\n')

  beforeEach(() => {
    setStringAsync.mockReset()
  })

  it('wraps identical adjacent fences independently and scrolls only selectable text', () => {
    const render = markdownFences()
    const first = render(source)
    expect(first.scroll).toBeUndefined()
    expect(first.wrap.props).toMatchObject({ accessibilityLabel: t('codeWrapLines'), accessibilityState: { checked: true } })
    expect(first.copy.props).toMatchObject({ accessibilityLabel: t('codeCopyBlock') })
    expect(textContent(first.wrap)).toBe(t('codeWrap'))
    expect(textContent(first.content)).toBe(draft)
    first.toggle()
    const off = render(source)
    expect(off.wrap.props).toMatchObject({ accessibilityState: { checked: false } })
    expect(off.scroll?.props.children).toBe(off.content)
    expect(textContent(off.content)).toBe(draft)
    expect(render(source, 1).scroll).toBeUndefined()
    off.toggle()
    expect(render(source).scroll).toBeUndefined()
  })

  it('copies the current token verbatim and ignores an earlier write that finishes late', async () => {
    const render = markdownFences()
    let finish!: (saved: boolean) => void
    const pending = new Promise<boolean>((resolve) => { finish = resolve })
    setStringAsync.mockReturnValueOnce(pending).mockResolvedValueOnce(true)
    render(partial).toggle()
    const earlier = render(partial).write()
    expect(textContent(render(partial).copy)).toBe(t('codeCopy'))
    expect(render(source).scroll).toBeDefined()
    await render(source).write()
    expect(setStringAsync.mock.calls).toEqual([['  Zoë'], [draft]])
    finish(false)
    await earlier
    expect(textContent(render(source).copy)).toBe(t('codeCopied'))
    expect(textContent(render(source, 1).copy)).toBe(t('codeCopy'))
    expect(textContent(render(partial).copy)).toBe(t('codeCopy'))
  })

  it.each(['false', 'rejection'])('keeps manual selection and retry available as text streams after %s', async (failure) => {
    const render = markdownFences()
    if (failure === 'false') setStringAsync.mockResolvedValueOnce(false)
    else setStringAsync.mockRejectedValueOnce(new Error('Unavailable'))
    await render(partial).write()
    const failed = render(source)
    expect(textContent(failed.copy)).toBe(t('codeCopy'))
    expect(textContent(failed.tree)).toContain(t('codeCopyFailed'))
    expect(textContent(failed.content)).toBe(draft)
    setStringAsync.mockResolvedValueOnce(true)
    await failed.write()
    expect(setStringAsync.mock.calls).toEqual([['  Zoë'], [draft]])
    expect(textContent(render(source).tree)).not.toContain(t('codeCopyFailed'))
    expect(textContent(render(source).copy)).toBe(t('codeCopied'))
  })
})

describe('local pictures in replies', () => {
  it('puts a preview under each list item that names it, once even through emphasis', () => {
    const path = 'file:///C:/agent/brain/session/scratch/first.png'
    const text = [
      '- before [first](' + path + ') and **[again](' + path + ')**',
      '- second ![shot](after%2041.PNG)',
      '- last [one](' + path + ')'
    ].join('\n')
    const tree = Markdown({ text, renderImage: (href) => '<' + href + '>' })
    expect(textContent(tree)).toBe('•before first and again<' + path + '>•second [shot]<after%2041.PNG>•last one<' + path + '>')
    expect(textContent(Markdown({ text }))).not.toContain(path)
  })

  it.each(['[image](a.jpg)', '![image](a.jpg)', '> [image](a.jpg)', '[image][id]\n\n[id]: a.jpg', '| A |\n|---|\n| ![B](a.jpg) |'])('finds the actual link in %s', (text) => {
    const renderImage = vi.fn(() => null)
    Markdown({ text, renderImage })
    expect(renderImage.mock.calls).toEqual([['a.jpg']])
  })

  it('leaves no empty brackets for a picture without a caption', () => {
    expect(textContent(Markdown({ text: '![](a.jpg)', renderImage: () => 'picture' }))).toBe('picture')
  })

  it('does not load code examples, external URLs, or non-image files', () => {
    const renderImage = vi.fn(() => null)
    Markdown({ text: '![x](https://example.org/a.png) [x](a.md) `[x](a.jpg)`\n\n    ![x](b.png)', renderImage })
    expect(renderImage).not.toHaveBeenCalled()
  })
})

describe('Markdown task lists', () => {
  it('draws a task as its mark and text, not the brackets again', () => {
    for (const source of ['- [x] done\n- [ ] open', '- [x] done\n\n- [ ] open']) {
      const text = textContent(Markdown({ text: source }))
      expect(text).toContain('☑')
      expect(text).toContain('☐')
      expect(text).not.toContain('[')
    }
  })
})
