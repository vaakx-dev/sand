import { effect, listen, media, onRaf, onTimeout, resizeObserver, scoped, sig, untrack, useSignal } from '@sand/reactive'
import { useSandTheme } from '@sand/ui'
import { clip } from '@sand/util'
import { useEffect, useRef, useState } from 'react'
import { Z_TOOLTIP } from './drawer'

interface Spot {
  top: number
  left: number
}

interface Tip {
  anchor: Element
  text: string
  round: number
}

type Source = 'pointer' | 'focus'
type Point = { x: number; y: number }

const DELAY_MS = 500
const WARM_MS = 300
const LONGEST = 400
const GAP = 6
const EDGE = 8

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

const spotFor = (bubble: Element, anchor: Element): Spot => {
  const target = anchor.getBoundingClientRect()
  const own = bubble.getBoundingClientRect()
  const above = target.top - GAP - own.height >= EDGE
  return {
    top: above ? target.top - GAP - own.height : clamp(target.bottom + GAP, EDGE, innerHeight - EDGE - own.height),
    left: clamp(target.left + target.width / 2 - own.width / 2, EDGE, innerWidth - EDGE - own.width),
  }
}

const named = new WeakSet<Element>()
const visibleText = (node: Element) => node.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const describe = (node: Element, text: string) => {
  if (named.has(node) || (!node.hasAttribute('aria-label') && !visibleText(node))) {
    named.add(node)
    if (text) node.setAttribute('aria-label', text)
    else node.removeAttribute('aria-label')
    return
  }
  if (text && text !== node.getAttribute('aria-label') && text !== visibleText(node)) node.setAttribute('aria-description', text)
  else node.removeAttribute('aria-description')
}

const adopt = (node: Element) => {
  const text = node.getAttribute('title')?.trim() ?? ''
  node.removeAttribute('title')
  node.setAttribute('data-tip', text)
  describe(node, text)
}

const adoptTitles = (from: Element) => {
  for (let node: Element | null = from; node; node = node.parentElement) if (node.hasAttribute('title')) adopt(node)
}

const clipped = (node: Element) => [node, ...node.querySelectorAll('*')].some(part => part.scrollWidth > part.clientWidth)

const tipOf = (node: Element) => {
  const text = node.getAttribute('data-tip') ?? ''
  return text === visibleText(node) && !clipped(node) ? '' : text
}

const restoreTitles = () => {
  for (const node of document.querySelectorAll('[data-tip]')) {
    node.setAttribute('title', node.getAttribute('data-tip') ?? '')
    node.removeAttribute('data-tip')
    node.removeAttribute('aria-description')
    if (named.has(node)) node.removeAttribute('aria-label')
  }
}

const live = (node: Element) => node.matches(':hover') || node.contains(document.activeElement)

const retitledIn = (records: MutationRecord[]) =>
  records.flatMap(({ type, target }) => (type === 'attributes' && target instanceof Element && target.hasAttribute('title') && live(target) ? [target] : []))

const inside = (node: Element | undefined, target: EventTarget | null) => Boolean(node && target instanceof Node && node.contains(target))
const elementOf = (target: EventTarget | null) => (target instanceof Element ? target : null)

export const createTooltips = () => {
  const tip = sig<Tip | undefined>(undefined)
  let rounds = 0
  let anchor: Element | undefined
  let source: Source | undefined
  let pressed: Element | undefined
  let point: Point | undefined
  let wait: (() => void) | undefined
  let frame: (() => void) | undefined
  let closedAt = 0

  const shown = () => untrack(() => tip.get()) !== undefined

  const reveal = (fresh: boolean) => {
    wait = undefined
    const text = anchor?.isConnected ? tipOf(anchor) : ''
    if (!anchor || !text) return tip.set(undefined)
    if (fresh) rounds++
    tip.set({ anchor, text: clip(text, LONGEST), round: rounds })
  }

  const close = () => {
    wait?.()
    wait = undefined
    if (shown()) closedAt = Date.now()
    tip.set(undefined)
    anchor = undefined
    source = undefined
  }

  const dismiss = (target: Element | null) => {
    pressed = anchor ?? target ?? undefined
    close()
    closedAt = 0
  }

  const open = (next: Element | null, from: Source) => {
    if (next && next === anchor) return
    close()
    if (!next || next === pressed) return
    anchor = next
    source = from
    if (from === 'focus' || Date.now() - closedAt < WARM_MS) reveal(true)
    else wait = onTimeout(() => reveal(true), DELAY_MS)
  }

  const hover = (target: Element) => {
    adoptTitles(target)
    const next = target.closest('[data-tip]')
    if (next || source === 'pointer') open(next, 'pointer')
  }

  const underPointer = () => {
    frame = undefined
    const target = point && document.elementFromPoint(point.x, point.y)
    if (target && source === 'pointer') hover(target)
  }

  const hovers = media('(any-hover: hover)')
  const pointer = ({ pointerType, clientX, clientY }: PointerEvent) =>
    pointerType === 'touch' || !untrack(() => hovers.get()) ? undefined : { x: clientX, y: clientY }
  let typing = false
  let last: Point | undefined
  let still: Element | undefined
  const moved = (at: Point) => at.x !== last?.x || at.y !== last?.y

  listen<PointerEvent>(document, 'pointerover', event => {
    const target = elementOf(event.target)
    const at = pointer(event)
    if (!target || !at) return
    still = moved(at) ? undefined : target
    if (!still) {
      point = at
      hover(target)
    }
  })
  listen<PointerEvent>(
    document,
    'pointermove',
    event => {
      const at = pointer(event)
      if (!at) return
      last = at
      if (still) {
        point = at
        hover(still)
      } else {
        point = at
      }
      still = undefined
    },
    { passive: true },
  )
  listen<PointerEvent>(document, 'pointerout', event => {
    const related = event.relatedTarget
    if (!related) point = undefined
    if (pressed && !inside(pressed, related)) pressed = undefined
    if (source === 'pointer' && !inside(anchor, related)) close()
  })
  listen<PointerEvent>(
    document,
    'pointerdown',
    event => {
      typing = false
      if (!pointer(event)) point = undefined
      dismiss(elementOf(event.target)?.closest('[data-tip]') ?? null)
    },
    true,
  )
  listen(document, 'focusin', event => {
    const target = elementOf(event.target)
    if (!target || !typing || !target.matches(':focus-visible')) return
    adoptTitles(target)
    open(target.hasAttribute('data-tip') ? target : null, 'focus')
  })
  listen(document, 'focusout', event => {
    if (event.target === pressed && source !== 'pointer') pressed = undefined
    if (source === 'focus' && event.target === anchor) close()
  })
  listen(document, 'keydown', () => (typing = true), true)
  listen<KeyboardEvent>(document, 'keydown', ({ key, target }) => {
    if (key === 'Escape' && shown()) dismiss(null)
    else if ((key === 'Enter' || key === ' ') && source === 'focus' && inside(anchor, target)) dismiss(null)
  })
  listen(
    document,
    'scroll',
    event => {
      if (event.target instanceof Node && anchor && event.target.contains(anchor)) close()
    },
    { capture: true, passive: true },
  )
  listen(window, 'blur', close)

  effect(() => {
    if (!hovers.get()) return
    const observer = new MutationObserver(records => {
      const retitled = retitledIn(records)
      const movedNodes = records.some(({ type }) => type === 'childList')
      for (const target of retitled) adoptTitles(target)
      if (anchor && !anchor.isConnected) close()
      else if (anchor && shown() && retitled.length) reveal(false)
      if (point && movedNodes && !frame) frame = onRaf(underPointer)
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] })
    return () => observer.disconnect()
  })

  scoped(() => {
    close()
    frame?.()
    restoreTitles()
  })

  return tip
}

export function TooltipOverlay({ tip }: { tip: ReturnType<typeof sig<Tip | undefined>> }) {
  const { tokens } = useSandTheme()
  const current = useSignal(tip)
  const ref = useRef<HTMLDivElement | null>(null)
  const [spot, setSpot] = useState<Spot | undefined>(undefined)

  useEffect(() => {
    const node = ref.current
    if (!node || !current) return
    const place = () => setSpot(spotFor(node, current.anchor))
    place()
    const ro = resizeObserver(node, place)
    return () => ro.disconnect()
  }, [current])

  if (!current) return null

  return (
    <div
      ref={ref}
      role="tooltip"
      style={{
        position: 'fixed',
        zIndex: Z_TOOLTIP,
        pointerEvents: 'none',
        maxWidth: 320,
        borderRadius: 6,
        backgroundColor: tokens.backgroundPress,
        color: tokens.color,
        padding: '4px 8px',
        fontSize: 12,
        lineHeight: '16px',
        boxShadow: '0 10px 15px -3px rgba(0,0,0,0.3), 0 4px 6px -4px rgba(0,0,0,0.3)',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        top: spot ? `${spot.top}px` : undefined,
        left: spot ? `${spot.left}px` : undefined,
      }}
    >
      {current.text}
    </div>
  )
}
