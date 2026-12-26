import { collectScope, disposeAll, effect, sig, type Cleanup, useComputed, useSignal, type Derive, type ReadableSignal, type Sig } from '@sand/reactive'
import { memo, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

type Source<T> = ReadableSignal<T> | Derive<T> | (() => T)
type WatchProps<T> = { source: Source<T>; children: (value: T) => ReactNode }

function Branch<T>({ value, children }: { value: T; children: WatchProps<T>['children'] }) {
  const effects = useMemo(() => new Array<{ run: () => Cleanup; stop: () => void }>(), [value])
  const render = useMemo(() => {
    const runs: Array<() => Cleanup> = []
    const branch = collectScope(() => children(value), run => {
      const index = runs.push(run) - 1
      return () => effects[index]?.stop()
    })
    return { ...branch, runs }
  }, [value, children, effects])
  useLayoutEffect(() => () => disposeAll(effects.splice(0).map(item => item.stop)), [effects])
  useLayoutEffect(() => {
    disposeAll(effects.splice(render.runs.length).map(item => item.stop))
    render.runs.forEach((run, index) => {
      const current = effects[index]
      if (current) current.run = run
      else {
        const item = { run, stop: () => {} }
        item.stop = effect(() => item.run())
        effects.push(item)
      }
    })
    return () => disposeAll(render.scope)
  }, [effects, render])
  return render.value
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

function RowView<T>({ item, children }: { item: T; children: (row: Sig<T>) => ReactNode }) {
  const [row] = useState(() => sig(item))
  useLayoutEffect(() => row.set(item), [item, row])
  return <Branch value={row}>{children}</Branch>
}

const Row = memo(RowView) as typeof RowView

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
    on('contextmenu', handlers.onContextMenu, stop)
    on('click', handlers.onClick)
    if (handlers.onSelectStart) on('selectstart', handlers.onSelectStart)
    return () => controller.abort()
  }
}
