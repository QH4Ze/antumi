import type { ReactNode } from 'react'
import { setOverviewFold, useWindow, type OverviewFolds } from '../window-store'
import { ChevronRightIcon } from './icons'

export function Panel({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="overview-panel" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {count !== undefined && <span className="overview-count">{count}</span>}
      </header>
      {children}
    </section>
  )
}

// A panel folded to its count until asked for, and open from then on while the window is. What is in
// it is drawn only while it is open.
export function FoldedPanel({ fold, title, count, hint, children }: { fold: keyof OverviewFolds; title: string; count: number; hint?: string; children: ReactNode }) {
  const open = useWindow((s) => s.overviewFolds[fold])
  return (
    <details className="overview-panel overview-fold" aria-label={title} open={open} onToggle={(event) => { if (event.target === event.currentTarget) setOverviewFold(fold, event.currentTarget.open) }}>
      <summary>
        <ChevronRightIcon />
        <h3>{title}</h3>
        <span className="overview-count">{count}</span>
        {hint && <span className="overview-fold-hint">{hint}</span>}
      </summary>
      {open && <div className="overview-fold-body">{children}</div>}
    </details>
  )
}
