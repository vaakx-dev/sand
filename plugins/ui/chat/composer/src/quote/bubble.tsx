import { listen, onMedia } from '@sand/reactive'
import { DomNode } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import { place } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComposerContext } from '../context'
import { fallbackWidth, spotFor } from './place'
import { clearSelection, readSelection, type Picked } from './selection'

type Quote = (text: string) => void

function ReplyBubble({ kit, quote }: { kit: Kit; quote: Quote }) {
  const button = useRef<HTMLButtonElement>(null)
  const pressing = useRef(false)
  const [touch, setTouch] = useState(false)
  const [picked, setPicked] = useState<Picked>()
  const [width, setWidth] = useState(fallbackWidth)
  const icon = useMemo(() => kit.icon('reply', 'md'), [kit])

  useEffect(() => {
    let dragging = false
    const update = () => {
      if (!pressing.current) setPicked(dragging ? undefined : readSelection())
    }
    const move = () => {
      if (button.current) update()
    }
    return joinDisposers(
      onMedia('(pointer: coarse)', setTouch),
      listen(document, 'selectionchange', update),
      listen<PointerEvent>(document, 'pointerdown', event => {
        const outside = !(event.target instanceof Node && button.current?.contains(event.target))
        dragging = outside && event.pointerType === 'mouse'
        if (outside) pressing.current = false
      }),
      listen(document, 'pointerup', () => {
        dragging = false
        update()
      }),
      listen<KeyboardEvent>(document, 'keydown', event => {
        if (event.key === 'Escape') setPicked(undefined)
      }),
      listen(window, 'scroll', move, true),
      listen(window, 'resize', move),
    )
  }, [])

  if (!picked) return null
  const { left, top } = spotFor(picked, touch, { width: innerWidth, height: innerHeight }, width)
  const reply = () => {
    pressing.current = false
    clearSelection()
    setPicked(undefined)
    quote(picked.text)
  }
  return (
    <button
      ref={node => {
        button.current = node
        if (node) setWidth(node.offsetWidth || fallbackWidth)
      }}
      type="button"
      className={`${kit.layer.menu} fixed inline-flex h-8 items-center gap-2 rounded-xl bg-neutral-800 px-3 text-sm text-neutral-100 shadow-xl hover:bg-neutral-700 animate-fade`}
      style={{ left, top }}
      onPointerDown={event => {
        pressing.current = true
        if (event.pointerType === 'mouse') event.preventDefault()
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') pressing.current = false
      }}
      onPointerCancel={() => {
        pressing.current = false
      }}
      onClick={reply}
    >
      <span className="inline-flex text-neutral-400"><DomNode node={icon} /></span>
      Quote in reply
    </button>
  )
}

export const replyBubble = (ctx: ComposerContext, quote: Quote) => place(ctx, 'overlay', () => <ReplyBubble kit={ctx.kit} quote={quote} />)
