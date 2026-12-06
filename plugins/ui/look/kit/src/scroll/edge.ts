import { collectScope, div, intersectionObserver, onRaf, onTimeout } from '@vaakx-dev/vrui'

const ahead = '75% 0px 0px 0px'
const idleDelay = 400

export const topEdge = (grow: () => boolean, trim: () => void) => {
  const sentinel = div({ class: 'anchor-none' })
  let near = false
  let queued = false
  let stopIdle: (() => void) | undefined

  const pump = () => {
    if (queued || !near) return
    queued = true
    collectScope(() =>
      onRaf(() => {
        queued = false
        if (near && sentinel.isConnected && grow()) pump()
      }),
    )
  }

  const watch = (scroller: HTMLElement) =>
    intersectionObserver(
      sentinel,
      entries => {
        near = entries.at(-1)?.isIntersecting ?? false
        pump()
      },
      { root: scroller, rootMargin: ahead },
    )

  const scrolled = () => {
    stopIdle?.()
    stopIdle = onTimeout(
      () => {
        if (!near) trim()
      },
      idleDelay,
      sentinel,
    )
  }

  return { sentinel, watch, pump, scrolled }
}
