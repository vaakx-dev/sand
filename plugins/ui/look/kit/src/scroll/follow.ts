import { onRaf, sig } from '@sand/reactive'
import { anchorOf, atEnd, shiftBy, toAnchor, toEnd } from './end'
import { scrollIntent } from '@sand/ui'
import { rowSizes } from './sizes'

export const followEnd = (scroller: HTMLElement, rowList: HTMLElement) => {
  const away = sig(false)
  const intent = scrollIntent(scroller)
  let pinned = true
  let top = 0
  let paused = false
  let stopEnd: (() => void) | undefined

  const cancelEnd = () => {
    stopEnd?.()
    stopEnd = undefined
  }

  const settle = (value: boolean) => {
    if (paused) return
    pinned = value
    top = scroller.scrollTop
    away.set(!value)
  }

  const keep = (value: boolean, shift = 0) => {
    cancelEnd()
    if (value) toEnd(scroller)
    else shiftBy(scroller, shift)
    settle(value)
  }

  const maintain = (shift = 0) => {
    if (paused) return
    const position = scroller.scrollTop
    if (pinned && position < top && !atEnd(scroller)) {
      if (intent.raising()) return keep(false, shift)
      intent.onLateRelay(() => {
        if (pinned && !paused) keep(false, position - scroller.scrollTop)
      })
    }
    keep(pinned, shift)
  }

  const scheduleEnd = () => {
    if (paused) return
    pinned = true
    away.set(false)
    if (stopEnd) return
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return keep(true)
    stopEnd = onRaf(() => {
      stopEnd = undefined
      if (pinned && !paused) maintain()
    })
  }

  return {
    away,
    pinned: () => pinned,
    watch: rowSizes(scroller, maintain, () => !pinned),
    scrolled() {
      if (paused) return
      if (scroller.scrollTop < top && intent.raising()) return keep(false)
      if (pinned) return maintain()
      keep(atEnd(scroller))
    },
    hold() {
      const kept = anchorOf(scroller, rowList)
      return () => {
        if (paused) return
        if (pinned) return keep(true)
        if (kept?.row.isConnected) toAnchor(scroller, kept)
        settle(false)
      }
    },
    moved: () => settle(pinned),
    intend: intent.intend,
    toEnd: () => keep(true),
    scheduleEnd,
    pause() {
      cancelEnd()
      paused = true
    },
    resume() {
      paused = false
      intent.reset()
      keep(true)
    },
  }
}
