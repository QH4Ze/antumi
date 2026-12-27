// A calendar day where the user is, as YYYY-MM-DD: compares as text, and is moved on by whole days
// whatever the clocks do.
export function dayKey(date: Date): string {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

const DAY_MS = 86_400_000
const utc = (key: string) => Date.parse(`${key}T00:00:00Z`)

export const addDays = (key: string, days: number): string => new Date(utc(key) + days * DAY_MS).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string): number => Math.round((utc(to) - utc(from)) / DAY_MS)
