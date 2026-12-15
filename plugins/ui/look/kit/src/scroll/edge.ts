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

  const watch = (scroller: HTMLElement) => {
    resizeObserver(scroller, pump)
    scoped(cancel)
  }

  return { watch, pump, cancel }
}
