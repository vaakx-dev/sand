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
  let programmaticTop: number | undefined

  const canRaf = () => typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'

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
    const moved = value ? toEnd(scroller) : shiftBy(scroller, shift)
    settle(value)
    if (moved) programmaticTop = top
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
    if (!canRaf()) return keep(true)
    stopEnd = onRaf(() => {
      stopEnd = undefined
      if (pinned && !paused) maintain()
    })
  }

  const onResize = (shift: number) => {
    if (paused) return
    if (!pinned && Math.abs(shift) < 1) return
    maintain(shift)
  }

  return {
    away,
    pinned: () => pinned,
    watch: rowSizes(scroller, onResize, () => !pinned),
    scrolled() {
      if (paused) return false
      const current = scroller.scrollTop
      if (current < top && intent.raising()) {
        programmaticTop = undefined
        keep(false)
        return true
      }
      if (programmaticTop !== undefined) {
        const expected = programmaticTop
        programmaticTop = undefined
        if (pinned && Math.abs(current - expected) <= 1) return false
      }
      if (pinned) {
        maintain()
        return true
      }
      keep(atEnd(scroller))
      return true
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
      programmaticTop = undefined
      paused = true
    },
    resume() {
      paused = false
      programmaticTop = undefined
      intent.reset()
      keep(true)
    },
  }
}
