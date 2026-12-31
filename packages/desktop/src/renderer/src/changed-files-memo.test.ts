import { container, elements, handler } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { changedFileTree } from './changed-file-tree'
import { ChangedFiles } from './components/Inspector'
import { setLocale } from './i18n'
import { usePreferences } from './preferences'

vi.mock('./changed-file-tree', { spy: true })

it('reuses the inspector tree until the files or view change', () => {
  const previous = usePreferences.getState().changedFilesView
  const { element } = container()
  const root = createRoot(element)
  const first = { path: 'src/one.ts', oldPath: null, kind: 'modified' as const, additions: 3, deletions: 1 }
  const files = [first]
  const draw = (entries = files) => act(() => {
    root.render(createElement(ChangedFiles, { files: entries, label: 'Changes', empty: 'Empty', onOpen: vi.fn() }))
  })
  try {
    usePreferences.setState({ changedFilesView: 'tree' })
    draw()
    draw()
    expect(changedFileTree).toHaveBeenCalledTimes(1)
    act(() => { usePreferences.setState({ changedFilesView: 'list' }) })
    const updated = [...files, { ...first, path: 'two.ts', additions: 5 }]
    draw(updated)
    expect(changedFileTree).toHaveBeenCalledTimes(1)
    expect(element.textContent).toContain('+8')
    act(() => { usePreferences.setState({ changedFilesView: 'tree' }) })
    expect(changedFileTree).toHaveBeenLastCalledWith(updated)
    draw(files)
    expect(changedFileTree).toHaveBeenCalledTimes(3)
    expect(element.textContent).not.toContain('two.ts')
  } finally {
    act(() => root.unmount())
    usePreferences.setState({ changedFilesView: previous })
  }
})

it.each(['tree', 'list'] as const)('keeps the %s rows while the inspector is drawn again', (view) => {
  const previous = usePreferences.getState().changedFilesView
  const { node, element } = container()
  const root = createRoot(element)
  // Only a row reads a file's kind.
  const row = vi.fn(() => 'untracked' as const)
  const files = [{ path: 'src/one.ts', oldPath: null, get kind() { return row() }, additions: null, deletions: null }]
  const draw = (onOpen: (file: string) => void) => act(() => {
    root.render(createElement(ChangedFiles, { files, label: 'Changes', empty: 'Empty', onOpen }))
  })
  const button = () => elements(node, (each) => each.getAttribute('class') === 'changed-file')[0]!
  try {
    setLocale('en')
    usePreferences.setState({ changedFilesView: view })
    const earlier = vi.fn()
    const latest = vi.fn()
    draw(earlier)
    expect(row).toHaveBeenCalled()
    row.mockClear()
    draw(latest)
    expect(row).not.toHaveBeenCalled()
    handler(button(), 'onClick')({})
    expect(earlier).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledWith('src/one.ts')
    const english = button().textContent
    act(() => setLocale('zh-CN'))
    expect(button().textContent).not.toBe(english)
  } finally {
    act(() => root.unmount())
    setLocale('zh-CN')
    usePreferences.setState({ changedFilesView: previous })
  }
})
