// A press on the scrollbar of what scrolls `container`, or of something scrolling inside it: past the
// area the element shows of itself, at its right or bottom.
export function pressedScrollbar({ target, offsetX, offsetY }: Pick<MouseEvent, 'target' | 'offsetX' | 'offsetY'>, container: Node | null): boolean {
  if (!(container && target instanceof HTMLElement && (target.contains(container) || container.contains(target)))) return false
  // An inline element has no client box, and no scrollbar either.
  return target.clientWidth > 0 && (offsetX >= target.clientWidth || offsetY >= target.clientHeight)
}
