import type { Milestones } from '@antumi/protocol'
import { z } from 'zod'
import { addDays, dayKey, daysBetween } from './day-key'

// The letters from Antumi's author: on which day of use each comes, and on how many days an agent
// must have worked by then, so that one who only installed it is not thanked for using it.
const LETTERS = [{ day: 7, active: 3 }, { day: 30, active: 8 }, { day: 100, active: 20 }] as const
export type LetterDay = (typeof LETTERS)[number]['day']
// An envelope stays out this many more days, or until opened: longer than a holiday away.
const GRACE_DAYS = 14
// Days between opening one letter and the next envelope, as day 100 and the end of a year can meet.
const GAP_DAYS = 3
// The years a letter was written for: each needs words of its own, and one without gets none.
const WRITTEN_YEARS = [2026]
const NEVER = '9999-12-31'

export const LetterState = z.object({
  // Core is not asked before this day; empty, it has not been yet.
  askOn: z.string(),
  // The latest letter opened, by its day; 0 for none.
  read: z.number(),
  // The latest year whose letter at its end was opened; 0 for none.
  yearRead: z.number().default(0),
  // The day a letter was last opened; empty where that is not known.
  openedOn: z.string().default('')
}).catch({ askOn: '', read: 0, yearRead: 0, openedOn: '' })
export type LetterState = z.infer<typeof LetterState>

// Whether a letter that may come until `last` waits for the one just opened: not if it would then never come.
function tooSoon(openedOn: string, today: string, last: string): boolean {
  if (openedOn === '' || openedOn > today) return false
  const next = addDays(openedOn, GAP_DAYS)
  return today < next && next <= last
}

// The letter whose envelope is out today, if any, and the next day worth asking again.
export function planLetter(use: Pick<Milestones, 'startedAt' | 'activeDays'>, { read, openedOn }: Pick<LetterState, 'read' | 'openedOn'>, today: string): { due: LetterDay | null; askOn: string } {
  const start = dayKey(new Date(use.startedAt))
  for (const { day, active } of LETTERS) {
    const first = addDays(start, day - 1)
    if (read >= day || today > addDays(first, GRACE_DAYS)) continue
    if (today < first) return { due: null, askOn: first }
    if (tooSoon(openedOn, today, addDays(first, GRACE_DAYS))) return { due: null, askOn: addDays(openedOn, GAP_DAYS) }
    return use.activeDays >= active ? { due: day, askOn: today } : { due: null, askOn: addDays(today, 1) }
  }
  return { due: null, askOn: NEVER }
}

// The year whose letter may be out today: from the last days of December to two weeks into January.
export function letterYear(today: string): number | null {
  const [year = 0, month, day = 0] = today.split('-').map(Number)
  const ending = month === 12 && day >= 28 ? year : month === 1 && day <= 14 ? year - 1 : null
  return ending !== null && WRITTEN_YEARS.includes(ending) ? ending : null
}

// That year, while its letter is still to be opened and need not wait for another.
export function unreadYear({ yearRead, openedOn }: Pick<LetterState, 'yearRead' | 'openedOn'>, today: string): number | null {
  const year = letterYear(today)
  return year !== null && yearRead < year && !tooSoon(openedOn, today, `${year + 1}-01-14`) ? year : null
}

// Not for one who first used it after that year, or has hardly used it.
export const yearLetterDue = (use: Pick<Milestones, 'startedAt' | 'activeDays'>, year: number): boolean =>
  new Date(use.startedAt).getFullYear() <= year && use.activeDays >= LETTERS[0].active

// Which day of use today is, the first being 1.
export const dayOfUse = (startedAt: number, today: string): number => daysBetween(dayKey(new Date(startedAt)), today) + 1
