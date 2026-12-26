import { resizeObserver } from '@sand/reactive'
import { nativeAnchoring } from './end'

const heightOf = (entry: ResizeObserverEntry) => entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height

export const rowSizes = (scroller: HTMLElement, resized: (shift: number) => void, measureShift: () => boolean = () => true) => {
  const heights = new WeakMap<Element, number>()
  const anchored = nativeAnchoring()

  const observer = resizeObserver(scroller, entries => {
    const compensate = !anchored && measureShift()
    let top: number | undefined
    let hidden: boolean | undefined
    let shift = 0
    for (const entry of entries) {
      const height = heightOf(entry)
      if (height === 0 && (hidden ??= scroller.clientHeight === 0)) continue
      const before = heights.get(entry.target)
      heights.set(entry.target, height)
      if (!compensate || before === undefined || before === height || entry.target === scroller) continue
      top ??= scroller.getBoundingClientRect().top
      const grown = height - before
      if (entry.target.getBoundingClientRect().bottom - grown <= top) shift += grown
    }
    resized(shift)
  })
  const watch = (node: Element) => {
    observer.observe(node, { box: 'border-box' })
    return () => observer.unobserve(node)
  }
  return Object.assign(watch, { height: (node: Element) => heights.get(node) })
}
