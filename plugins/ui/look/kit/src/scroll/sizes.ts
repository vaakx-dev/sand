import { resizeObserver } from '@vaakx-dev/vrui'
import { nativeAnchoring } from './end'

const heightOf = (entry: ResizeObserverEntry) => entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height

export const rowSizes = (scroller: HTMLElement, resized: (shift: number) => void, measureShift: () => boolean = () => true) => {
  const heights = new WeakMap<Element, number>()
  const anchored = nativeAnchoring()

  const recordHeights = (entries: ResizeObserverEntry[]) => {
    for (const entry of entries) {
      const height = heightOf(entry)
      if (height) heights.set(entry.target, height)
    }
  }

  const shiftAbove = (entries: ResizeObserverEntry[]) => {
    const top = scroller.getBoundingClientRect().top
    let shift = 0
    for (const entry of entries) {
      const height = heightOf(entry)
      if (!height) continue
      const before = heights.get(entry.target)
      heights.set(entry.target, height)
      if (before === undefined || entry.target === scroller) continue
      const grown = height - before
      if (entry.target.getBoundingClientRect().bottom - grown <= top) shift += grown
    }
    return shift
  }

  const observer = resizeObserver(scroller, entries => {
    if (anchored) return resized(0)
    if (!measureShift()) {
      recordHeights(entries)
      return resized(0)
    }
    resized(shiftAbove(entries))
  })
  return (node: Element) => {
    observer.observe(node)
    return () => observer.unobserve(node)
  }
}
