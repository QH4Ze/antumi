import { Children, isValidElement, type ReactNode } from 'react'
import { Task } from '@antumi/protocol'
import { expect, it, vi } from 'vitest'
import { strings, t } from '../i18n'
import { TasksScreen } from './TasksScreen'

const state = vi.hoisted((): { tasks: Record<string, Task> } => ({ tasks: {} }))

// Inspect the screen's elements without loading the native renderer.
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useMemo: <T>(read: () => T) => read(),
  useState: <T>(initial: T) => [initial]
}))
vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }))
vi.mock('lucide-react-native', () => ({}))
vi.mock('../components/agent-face', () => ({}))
vi.mock('../components/conversation-row', () => ({}))
vi.mock('../components/project-filter', () => ({ ProjectFilter: () => null }))
vi.mock('../components/ringed-avatar', () => ({}))
vi.mock('../components/tab-screen', () => ({ TabScreen: () => null }))
vi.mock('../components/task-glyph', () => ({ TaskGlyph: () => null }))
vi.mock('../components/ui', () => ({ ListGroup: () => null }))
vi.mock('../project-filter', () => ({ useProjectFilter: () => ({ project: '/B' }) }))
vi.mock('../session', () => ({ useSession: (select: (s: typeof state) => unknown) => select(state) }))
vi.mock('../theme', () => ({ space: { sm: 6 } }))

it('counts the selected project’s review cards in the header', () => {
  const task = (id: string, path: string, status: Task['status']) => Task.parse({
    id, title: id, status, details: '', agent: null, dependsOn: [], createdAt: 0, updatedAt: 0,
    repos: [{ path, branch: null, worktreePath: null }]
  })
  state.tasks = { a: task('a', '/A', 'review'), b: task('b', '/B', 'running') }

  const review = () => {
    const { props } = TasksScreen()
    const groups = Children.toArray(props.children).filter(isValidElement<{ title?: string; children?: ReactNode }>)
    const group = groups.find(({ props }) => props.title === strings.status.review)
    return { cards: Children.count(group?.props.children), note: props.note }
  }

  expect(review()).toEqual({ cards: 0, note: undefined })
  state.tasks = { ...state.tasks, b: task('b', '/B', 'review') }
  expect(review()).toEqual({ cards: 1, note: t('reviewNote', { count: 1 }) })
})
