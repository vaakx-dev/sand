import { intersectionObserver, onRaf, onTimeout } from '@sand/reactive'
import { createRef } from 'react'

const ahead = '75% 0px 0px 0px'
const idleDelay = 400

export const topEdge = (grow: () => boolean, trim: () => void) => {
  const sentinel = createRef<HTMLDivElement>()
  let near = false
  let queued = false
  let stopIdle: (() => void) | undefined

  const pump = () => {
    if (queued || !near) return
    queued = true
    onRaf(() => {
      queued = false
      if (near && sentinel.current?.isConnected && grow()) pump()
    })
  }

  const watch = (scroller: HTMLElement) =>
    intersectionObserver(
      sentinel.current!,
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
    )
  }

  return { sentinel, watch, pump, scrolled }
}
