import { sig, useSignal, type Sig } from '@sand/reactive'
import { dismissible, returnFocus, selectingIn, Sheet } from '@sand/ui'
import type { MenuAction } from '@sand/ui-shell/contract'
import { useCallback, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { controlButton, iconButton, type ButtonProps } from '../buttons/button'
import type { MenuSpec } from '../contract'
import { icon } from '../icons/lucide'
import { live, type ClassValue } from '../live'
import { pressMenu, type PressAt } from '../menus/press'
import { placeLook } from '../surface'
import { Items } from './items'
import { arrowKeys, focusFirst } from './keyboard'

export interface MenuRequest extends PressAt, MenuSpec {
  above?: number
  step?: string
  expand?: string
}

function MenuLayer({ request, close }: { request: MenuRequest; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const armed = useRef(!request.touch || !!request.step)
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) close()
    },
    [close],
  )
  useLayoutEffect(() => {
    const node = ref.current!
    node.addEventListener('keydown', arrowKeys)
    const restore = returnFocus(node, request.from)
    const stops = [restore, () => node.removeEventListener('keydown', arrowKeys)]
    if (!request.touch) {
      const place = () => {
        const { width, height } = node.getBoundingClientRect()
        const { x, y, above = y } = request
        node.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`
        node.style.top = `${y + height > innerHeight - 8 ? Math.max(8, above - height) : y}px`
      }
      const outside = ({ target }: PointerEvent) => {
        if (target instanceof Node && !node.contains(target) && !request.from.contains(target)) close()
      }
      const observer = new ResizeObserver(place)
      observer.observe(node)
      place()
      if (!request.step) focusFirst(node)
      document.addEventListener('pointerdown', outside, true)
      window.addEventListener('resize', close)
      stops.push(
        dismissible(close),
        () => observer.disconnect(),
        () => document.removeEventListener('pointerdown', outside, true),
        () => window.removeEventListener('resize', close),
      )
    }
    return () => {
      for (const stop of stops) stop()
    }
  }, [request, close])
  const panel = (
    <div
      role="menu"
      aria-label={request.title}
      ref={ref}
      data-menu-layer=""
      style={request.touch ? undefined : { maxHeight: 'calc(100dvh - 1rem)', maxWidth: 'calc(100vw - 1rem)' }}
      onPointerDown={() => {
        armed.current = true
      }}
      onClickCapture={event => {
        if (!armed.current && event.detail) event.stopPropagation()
      }}
      className={request.touch ? 'flex flex-col' : 'ui-panel ui-floating fixed z-40 flex min-w-48 flex-col overflow-auto bg-neutral-950 p-1.5'}
    >
      <Items request={request} close={close} />
    </div>
  )
  if (!request.touch) return panel
  return (
    <Sheet
      open
      onOpenChange={onOpenChange}
      detent="full"
      title={
        <>
          {request.title}
          {request.subtitle && <div className="text-xs text-neutral-500">{request.subtitle}</div>}
        </>
      }
    >
      {panel}
    </Sheet>
  )
}

function MenuView({ opened, close }: { opened: Sig<MenuRequest | undefined>; close: () => void }) {
  const request = useSignal(opened)
  return request ? createPortal(<MenuLayer request={request} close={close} />, document.body) : null
}
type TargetLook = 'row' | 'text'

interface MoreButtonProps {
  title?: string
  size?: 'sm' | 'md'
}

const gap = 4

const belowOf = (event: MouseEvent): (PressAt & { above: number }) | undefined => {
  const from = event.currentTarget
  if (!(from instanceof HTMLElement)) return undefined
  const box = from.getBoundingClientRect()
  const touch = event instanceof PointerEvent && event.pointerType === 'touch'
  return { x: box.left, y: box.bottom + gap, above: box.top - gap, touch, from }
}

const textPress = (press: ReturnType<typeof pressMenu>) => {
  let touch = false
  return {
    ...press.props,
    onPointerDown(event: PointerEvent) {
      touch = event.pointerType === 'touch'
      if (!touch) press.props.onPointerDown(event)
    },
    onContextMenu(event: MouseEvent) {
      if (touch || selectingIn(event.currentTarget)) return
      press.props.onContextMenu(event)
    },
  }
}

export const contextMenu = () => {
  const opened = sig<MenuRequest | undefined>(undefined)
  const close = () => opened.set(undefined)
  const open = (request: MenuRequest) => {
    if (request.actions.length) opened.set(request)
  }

  const target = (spec: (at: PressAt) => MenuSpec | undefined, onClick?: (event: MouseEvent) => void, look: TargetLook = 'row') => {
    const press = pressMenu(at => {
      const found = spec(at)
      if (found) open({ ...at, ...found })
    })
    const click = (event: MouseEvent) => {
      if (!press.held()) onClick?.(event)
    }
    if (look === 'text') return { ...textPress(press), onClick: click }
    return { ...press.props, onSelectStart: (event: Event) => event.preventDefault(), onClick: click }
  }

  const openBelow = (event: MouseEvent, spec: () => MenuSpec | undefined) => {
    const at = belowOf(event)
    const found = at && spec()
    if (at && found) open({ ...at, ...found })
  }

  const button = (spec: () => MenuSpec | undefined, { title = 'More actions', size = 'md' }: MoreButtonProps = {}) => {
    let trigger: HTMLElement | undefined
    return live(() =>
      spec()?.actions.length
        ? iconButton(
            {
              size,
              title,
              'aria-label': title,
              'aria-haspopup': 'menu',
              'aria-expanded': () => !!trigger && opened.get()?.from === trigger,
              onMount: node => {
                trigger = node
              },
              onClick: event => {
                event.stopPropagation()
                if (opened.get()?.from === event.currentTarget) close()
                else openBelow(event, spec)
              },
            },
            icon('more', size),
          )
        : null,
    )
  }
  const view = () => <MenuView opened={opened} close={close} />
  return { target, open, openBelow, button, close, view }
}

export type ContextMenu = ReturnType<typeof contextMenu>

export const confirm = (event: MouseEvent) => {
  const at = belowOf(event)
  return (action: MenuAction) => {
    if (!at) return
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const close = () => {
      root.unmount()
      host.remove()
    }
    root.render(<MenuLayer request={{ ...at, title: action.label, actions: [action], step: action.id }} close={close} />)
  }
}

interface ConfirmButtonProps {
  action: MenuAction
  disabled?: () => boolean
  size?: ButtonProps['size']
  class?: ClassValue
}
export const confirmButton = ({ action, disabled, size = 'sm', class: extra }: ConfirmButtonProps) =>
  controlButton(
    action.danger ? 'border border-neutral-700 bg-neutral-800 font-semibold text-neutral-100 hover:bg-neutral-700' : placeLook(false, 'group'),
    {
      size,
      class: extra,
      disabled,
      'aria-haspopup': 'dialog',
      onClick: event => {
        event.stopPropagation()
        confirm(event)(action)
      },
    },
    action.label,
  )
