import { collectScope, onRaf, resizeObserver, scoped } from '@sand/reactive'

export const topEdge = (update: () => void) => {
  let pending: (() => void) | undefined

  const pump = () => {
    pending ??= collectScope(() => onRaf(() => {
      pending = undefined
      update()
    })).value
  }

  const cancel = () => {
    pending?.()
    pending = undefined
  }

  const watch = (node: HTMLElement, pinned?: () => boolean) => {
    let previous = 0
    resizeObserver(node, ([entry]) => {
      if (!entry) return
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
      const growing = previous > 0 && height >= previous
      previous = height
      if (!growing || !pinned?.()) pump()
    })
    scoped(cancel)
  }

  return { watch, pump, cancel }
}
