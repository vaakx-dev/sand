import { collectScope, disposeAll, effect, isReactive, read, type ReactiveValue } from '@sand/reactive'
import { Children, useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'

export type Value<T> = T | ReactiveValue<T>
export type Child = Value<ReactNode> | Child[]
export type ClassValue = Value<string | false | null | undefined> | ClassValue[] | (() => ClassValue[])

function Live({ render }: { render: () => ReactNode }) {
  const store = useMemo(() => {
    let current = render()
    return {
      get: () => current,
      subscribe: (notify: () => void) => {
        let mounted = false
        return effect(() => {
          const next = render()
          if (mounted) {
            current = next
            notify()
          }
          mounted = true
        })
      },
    }
  }, [render])
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

export const live = (render: () => ReactNode) => <Live render={render} />

export const content = (child: Child): ReactNode => {
  if (Array.isArray(child)) return child.length === 1 ? content(child[0]) : Children.toArray(child.map(content))
  return isReactive(child) ? live(() => read(child)) : child
}

export const classes = (...values: ClassValue[]): string =>
  values
    .map(value => {
      const part = typeof value === 'function' ? value() : value
      return Array.isArray(part) ? classes(...part) : read(part)
    })
    .filter(Boolean)
    .join(' ')

export interface Props<T extends HTMLElement> {
  class?: ClassValue
  style?: Value<CSSProperties>
  id?: Value<string>
  title?: Value<string | undefined>
  role?: string
  tabIndex?: Value<number>
  disabled?: Value<boolean>
  autofocus?: boolean
  onMount?(node: T): void | (() => void)
  onClick?(event: MouseEvent): void
  onMouseDown?(event: MouseEvent): void
  onMouseMove?(event: MouseEvent): void
  onPointerDown?(event: PointerEvent): void
  onPointerMove?(event: PointerEvent): void
  onPointerUp?(event: PointerEvent): void
  onPointerCancel?(event: PointerEvent): void
  onContextMenu?(event: MouseEvent): void
  onSelectStart?(event: Event): void
  onKeyDown?(event: KeyboardEvent): void
  onBlur?(event: FocusEvent): void
  onFocus?(event: FocusEvent): void
  [attribute: `aria-${string}` | `data-${string}`]: Value<string | boolean | number | undefined>
}

interface Attributes<T extends HTMLElement> {
  className: string
  autoFocus?: boolean
  ref?: (node: T | null) => void | (() => void)
}

export function withProps<T extends HTMLElement>(
  { class: extra, onMount, autofocus, ...props }: Props<T>,
  look: ClassValue,
  render: (attributes: Attributes<T>) => ReactNode,
) {
  const listeners: [string, EventListener][] = []
  const fields: [string, unknown][] = []
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on') && typeof value === 'function') listeners.push([name.slice(2).toLowerCase(), value as EventListener])
    else fields.push([name, value])
  }
  const ref = (node: T | null) => {
    if (!node) return
    for (const [name, handler] of listeners) node.addEventListener(name, handler)
    const { value, scope } = collectScope(() => onMount?.(node))
    return () => {
      for (const [name, handler] of listeners) node.removeEventListener(name, handler)
      value?.()
      disposeAll(scope)
    }
  }
  return live(() => {
    const attributes: Record<string, unknown> = {}
    for (const [name, value] of fields) attributes[name] = isReactive(value) ? read(value) : value
    return render({ ...attributes, autoFocus: autofocus, className: classes(look, extra), ref: onMount || listeners.length ? ref : undefined })
  })
}
