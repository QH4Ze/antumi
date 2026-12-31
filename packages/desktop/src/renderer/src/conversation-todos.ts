import { useEffect } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { openTodoCount, type TodoGroup } from '@antumi/protocol'
import { useCore, usePerform } from './core-store'
import { useHosts } from './host-scope'
import type { CoreState } from './host-store'
import type { OpenTodos } from './conversation-list-items'

// Each conversation's to-dos as core last told: read once a conversation's panel wants them, then
// kept current by todos.changed.
const useTodoStore = create<Record<string, readonly TodoGroup[]>>()(() => ({}))

const NONE: readonly TodoGroup[] = []
const NO_OPEN_TODOS: OpenTodos = {}

export function receiveTodos(conversationId: string, groups: readonly TodoGroup[]): void {
  useTodoStore.setState({ [conversationId]: groups })
}

// Those of a host that leaves the window.
export function forgetTodos(gone: (conversationId: string) => boolean): void {
  useTodoStore.setState((s) => Object.fromEntries(Object.entries(s).filter(([id]) => !gone(id))), true)
}

export function getAllTodos(): Readonly<Record<string, readonly TodoGroup[]>> {
  return useTodoStore.getState()
}

// Where core keeps to-dos and the user has not turned them off (ChatSettings.userTodos).
export function useTodosShown(): boolean {
  return useCore((s) => (s.rpc?.features.includes('conversation-todos') ?? false) && s.chatSettings?.userTodos !== false)
}

// Every conversation's to-dos known so far: those with something left, all read at connect
// (todos.open), and any other a panel has read since.
export function useAllTodos(): Readonly<Record<string, readonly TodoGroup[]>> {
  return useTodoStore((s) => s)
}

// Which conversations have something left to do. Not `wanted`, it answers none, so a change to a list
// redraws nobody.
export function useOpenTodos(wanted: boolean): OpenTodos {
  return useTodoStore(useShallow((s): OpenTodos => wanted
    ? Object.fromEntries(Object.entries(s).flatMap(([id, groups]) => openTodoCount(groups) > 0 ? [[id, true as const]] : []))
    : NO_OPEN_TODOS))
}

export const overviewShown = (s: CoreState): boolean => (s.rpc?.features.includes('todo-overview') ?? false) && s.chatSettings?.userTodos !== false

// On any host: each one's to-dos are read at connect only where it keeps them so.
export function useTodoOverviewShown(): boolean {
  return useHosts(overviewShown).some(({ value }) => value)
}

// How many of a conversation's to-dos are not done, for a badge where the panel is closed.
export function useOpenTodoCount(conversationId: string | null): number {
  return openTodoCount(useConversationTodos(conversationId))
}

// The conversation's to-dos, read from core the first time they are wanted; empty until then and
// on a core that keeps none.
export function useConversationTodos(conversationId: string | null): readonly TodoGroup[] {
  const perform = usePerform()
  const shown = useTodosShown()
  const known = useTodoStore((s) => (conversationId ? s[conversationId] : undefined))
  useEffect(() => {
    if (!shown || !conversationId || known !== undefined) return
    void perform((rpc) => rpc.call('todos.list', { id: conversationId })).then((groups) => {
      if (groups) receiveTodos(conversationId, groups)
    })
  }, [shown, conversationId, known, perform])
  return known ?? NONE
}
