import { describe, expect, it } from 'vitest'
import { festivalOn } from './festivals'

const on = (day: string, language = 'zh-CN') => festivalOn(new Date(`${day}T09:00:00`), language)

describe('festivalOn', () => {
  it.each([
    ['2026-12-31', null], ['2027-01-01', 'newYear'], ['2027-01-04', 'newYear'], ['2027-01-05', null],
    ['2027-02-04', null], ['2027-02-05', 'springEve'], ['2027-02-06', 'spring'], ['2027-02-12', 'spring'], ['2027-02-13', null],
    ['2027-06-07', null], ['2027-06-08', 'dragonBoat'], ['2027-06-09', 'dragonBoat'], ['2027-06-10', null], ['2028-01-25', 'springEve']
  ])('%s is %s', (day, festival) => expect(on(day)).toBe(festival))

  it('keeps Chinese festivals to the Chinese interface, and New Year to everyone', () => {
    expect(on('2027-02-06', 'en')).toBeNull()
    expect(on('2027-06-09', 'pt-BR')).toBeNull()
    expect(on('2028-01-01', 'en')).toBe('newYear')
  })
})
