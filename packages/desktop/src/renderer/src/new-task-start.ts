import { useEffect } from 'react'
import { hostForNew } from './front-host'
import { openNewTask } from './window-store'

// What the new-task key opens: while the task board shows, what its own button does, which names the
// key; anywhere else, a task from scratch.
let boardStart: (() => void) | null = null

export function useBoardNewTask(start: () => void): void {
  useEffect(() => {
    boardStart = start
    return () => { if (boardStart === start) boardStart = null }
  })
}

export function startNewTask(): void {
  if (boardStart) boardStart()
  else openNewTask(hostForNew())
}
