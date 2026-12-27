import { useEffect, useState } from 'react'

// Whether an element is on screen in a window that is: a hidden panel or a minimised window is not.
export function useShown(element: HTMLElement | null): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!element) return
    let onScreen = false
    const update = () => setShown(onScreen && document.visibilityState === 'visible')
    const observer = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)?.isIntersecting ?? false
      update()
    })
    observer.observe(element)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [element])
  return shown
}
