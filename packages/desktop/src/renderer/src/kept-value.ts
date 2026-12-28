import { useRef } from 'react'
import { getLanguage } from './i18n'

// What a chat derives from its items is rebuilt on every frame a reply streams, mostly into what it
// already was. This hands back the value from before where `keep` finds it unchanged, so memoized
// components and context readers skip the frame. A language switch keeps nothing: they have their
// text to write again.
export function useKept<T>(next: T, keep: (previous: T, next: T) => T): T {
  const language = getLanguage()
  const held = useRef<{ value: T; language: string } | null>(null)
  const value = held.current?.language === language ? keep(held.current.value, next) : next
  held.current = { value, language }
  return value
}

export function keepList<T>(previous: readonly T[], next: readonly T[]): readonly T[] {
  return previous.length === next.length && next.every((value, index) => Object.is(value, previous[index])) ? previous : next
}

export function keepMap<K, V>(previous: ReadonlyMap<K, V>, next: ReadonlyMap<K, V>): ReadonlyMap<K, V> {
  return previous.size === next.size && [...next].every(([key, value]) => previous.has(key) && Object.is(value, previous.get(key))) ? previous : next
}

export function keepSet<T>(previous: ReadonlySet<T>, next: ReadonlySet<T>): ReadonlySet<T> {
  return previous.size === next.size && [...next].every((value) => previous.has(value)) ? previous : next
}
