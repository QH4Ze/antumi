import { addDays, dayKey } from './day-key'

// The days, a stretch of them so that who was away still sees it, the new conversation page dresses up for. Lunar ones are listed rather than worked out:
// the platform's Chinese calendar puts the 2027 Spring Festival a day late.
export type Festival = 'newYear' | 'springEve' | 'spring' | 'dragonBoat'

const SPRING = ['2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03']
const DRAGON_BOAT = ['2027-06-09', '2028-05-28', '2029-06-16', '2030-06-05']

// Chinese festivals are for those who read the interface in Chinese; New Year is everyone's.
export function festivalOn(date: Date, language: string): Festival | null {
  const today = dayKey(date)
  if (today.slice(5) >= '01-01' && today.slice(5) <= '01-04') return 'newYear'
  if (!language.startsWith('zh')) return null
  if (DRAGON_BOAT.includes(today) || DRAGON_BOAT.includes(addDays(today, 1))) return 'dragonBoat'
  for (const first of SPRING) {
    if (today === addDays(first, -1)) return 'springEve'
    if (today >= first && today <= addDays(first, 6)) return 'spring'
  }
  return null
}
