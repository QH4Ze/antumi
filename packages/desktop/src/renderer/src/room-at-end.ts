import { useLayoutEffect, useState, type RefObject } from 'react'

// The 24px kept from the row's end (occasions.css), and a little air before what is in it.
const GAP = 24 + 12

// How many of `widths`, narrowest first, the row an element sits in has free at its right end. The row's own things come
// and go and change size without a render here, so it is watched.
export function useRoomAtEnd(ref: RefObject<HTMLElement | null>, widths: readonly number[]): number {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const own = ref.current
    const row = own?.parentElement
    if (!own || !row || typeof ResizeObserver !== 'function') return
    const others = () => [...row.children].filter((child) => child !== own)
    const measure = () => {
      const end = Math.max(row.getBoundingClientRect().left, ...others().map((child) => child.getBoundingClientRect().right))
      const free = row.getBoundingClientRect().right - end - GAP
      setRoom(widths.filter((width) => width <= free).length)
    }
    const sizes = new ResizeObserver(measure)
    const watch = () => {
      sizes.disconnect()
      sizes.observe(row)
      for (const child of others()) sizes.observe(child)
      measure()
    }
    const children = new MutationObserver(watch)
    children.observe(row, { childList: true })
    watch()
    return () => { sizes.disconnect(); children.disconnect() }
  }, [ref, widths])
  return room
}
