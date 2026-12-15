import { collectScope, disposeAll, sig, useComputed, useSignal, type Derive, type ReadableSignal, type Sig } from '@sand/reactive'
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

type Source<T> = ReadableSignal<T> | Derive<T> | (() => T)
type WatchProps<T> = { source: Source<T>; children: (value: T) => ReactNode }

function Branch<T>({ value, children }: { value: T; children: WatchProps<T>['children'] }) {
  const { value: content, scope } = useMemo(() => collectScope(() => children(value)), [value, children])
  useLayoutEffect(() => () => disposeAll(scope), [scope])
  return content
}

function ReadSignal<T>({ source, children }: WatchProps<T> & { source: ReadableSignal<T> }) {
  return <Branch value={useSignal(source)}>{children}</Branch>
}
function ReadComputed<T>({ source, children }: WatchProps<T> & { source: () => T }) {
  return <Branch value={useComputed(source)}>{children}</Branch>
}
export function Watch<T>({ source, children }: WatchProps<T>) {
  return !('get' in source) ? <ReadComputed source={source}>{children}</ReadComputed> : <ReadSignal source={source}>{children}</ReadSignal>
}

export function When({ source, children }: { source: Source<boolean>; children: () => ReactNode }) {
  return <Watch source={source}>{shown => (shown ? children() : null)}</Watch>
}

function Row<T>({ item, children }: { item: T; children: (row: Sig<T>) => ReactNode }) {
  const [row] = useState(() => sig(item))
  useLayoutEffect(() => row.set(item), [item, row])
  return <Branch value={row}>{children}</Branch>
}

export function Rows<T>({
  items,
  identify,
  children,
}: {
  items: ReadableSignal<T[]> | Derive<T[]>
  identify: (item: T) => string | number
  children: (row: Sig<T>) => ReactNode
}) {
  return useSignal(items).map(item => (
    <Row key={identify(item)} item={item}>
      {children}
    </Row>
  ))
}

export function menuTarget(
  handlers: {
    onPointerDown(event: PointerEvent): void
    onPointerMove(event: PointerEvent): void
    onPointerUp(event: PointerEvent): void
    onPointerCancel(event: PointerEvent): void
    onContextMenu(event: MouseEvent): void
    onClick(event: MouseEvent): void
    onSelectStart?(event: Event): void
  },
  stop = false,
) {
  return (node: HTMLElement | null) => {
    if (!node) return
    const controller = new AbortController()
    const on = <K extends keyof HTMLElementEventMap>(name: K, run: (event: HTMLElementEventMap[K]) => void, halt = false) =>
      node.addEventListener(
        name,
        event => {
          if (halt) event.stopPropagation()
          run(event)
        },
        { signal: controller.signal },
      )
    on('pointerdown', handlers.onPointerDown, stop)
    on('pointermove', handlers.onPointerMove)
    on('pointerup', handlers.onPointerUp)
    on('pointercancel', handlers.onPointerCancel)
    on('contextmenu', handlers.onContextMenu, stop)
    on('click', handlers.onClick)
    if (handlers.onSelectStart) on('selectstart', handlers.onSelectStart)
    return () => controller.abort()
  }
}
