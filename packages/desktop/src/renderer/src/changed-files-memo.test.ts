import { container } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { changedFileTree } from './changed-file-tree'
import { ChangedFiles } from './components/Inspector'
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
