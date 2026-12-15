import { onRaf, sig } from '@sand/reactive'
import { anchorOf, atEnd, shiftBy, toAnchor, toEnd, type Anchor } from './end'
import { scrollIntent } from '@sand/ui'
import { rowSizes } from './sizes'

export const followEnd = (scroller: HTMLElement, rowList: HTMLElement) => {
  const away = sig(false)
  const intent = scrollIntent(scroller)
  let pinned = true
  let top = 0
  let anchor: Anchor | undefined
  let paused = false
  let stopEnd: (() => void) | undefined

  const cancelEnd = () => {
    stopEnd?.()
    stopEnd = undefined
  }

  const settle = (value: boolean, kept?: Anchor) => {
    if (paused) return
    pinned = value
    top = scroller.scrollTop
    anchor = value ? undefined : (kept ?? anchorOf(scroller, rowList))
    away.set(!value)
  }

  const keep = (value: boolean, shift = 0) => {
    cancelEnd()
    if (value) toEnd(scroller)
    else shiftBy(scroller, shift)
    const unchanged = !value && shift === 0 && anchor?.row.isConnected && scroller.scrollTop === top
    settle(value, unchanged ? anchor : undefined)
  }

  const maintain = (shift = 0) => {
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
    anchor = undefined
    away.set(false)
    if (stopEnd) return
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return keep(true)
    stopEnd = onRaf(() => {
      stopEnd = undefined
      if (pinned && !paused) maintain()
    })
  }

  const backToPlace = () => {
    if (pinned || !anchor?.row.isConnected) return keep(true)
    toAnchor(scroller, anchor)
    settle(false, anchor)
  }

  return {
    away,
    pinned: () => pinned,
    watch: rowSizes(scroller, maintain, () => !pinned),
    scrolled() {
      if (scroller.scrollTop < top && intent.raising()) return keep(false)
      if (pinned) return maintain()
      keep(atEnd(scroller))
    },
    hold() {
      const kept = anchorOf(scroller, rowList)
      return () => {
        if (paused) return
        if (pinned) return keep(true)
        if (!kept?.row.isConnected) return settle(false)
        toAnchor(scroller, kept)
        settle(false, kept)
      }
    },
    moved: (kept?: Anchor) => settle(pinned, kept),
    intend: intent.intend,
    toEnd: () => keep(true),
    scheduleEnd,
    pause() {
      cancelEnd()
      paused = true
    },
    resume() {
      paused = false
      if (pinned || !anchor?.row.isConnected) return scheduleEnd()
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return backToPlace()
      cancelEnd()
      stopEnd = onRaf(() => {
        stopEnd = undefined
        if (!paused) backToPlace()
      })
    },
  }
}
