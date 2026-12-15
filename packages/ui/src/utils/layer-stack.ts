import { disposeAll, listen } from '@sand/reactive'

interface OpenLayer {
  close: () => void
  overlay: boolean
}

const stack: OpenLayer[] = []
const closeListeners = new Set<() => void>()

export const onCloseRequest = (close: () => void): (() => void) => {
  closeListeners.add(close)
  return () => {
    closeListeners.delete(close)
  }
}

export const requestCloseLayers = () => {
  for (const close of Array.from(closeListeners)) close()
}

export const hasOpenLayer = (overlaysOnly = false) => stack.some(open => open.overlay || !overlaysOnly)

export const closeTopLayer = () => {
  const top = stack.at(-1)
  top?.close()
  return top !== undefined
}

export const dismissible = (close: () => void, { overlay = true } = {}) => {
  const entry: OpenLayer = { close, overlay }
  stack.push(entry)
  const stops: (() => void)[] = [onCloseRequest(close)]
  if (typeof window !== 'undefined') {
    stops.push(
      listen<KeyboardEvent>(window, 'keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || stack.at(-1) !== entry) return
        event.preventDefault()
        close()
      }),
    )
    if (overlay) stops.push(listen(window, 'popstate', close))
  }
  return () => {
    disposeAll(stops)
    const index = stack.lastIndexOf(entry)
    if (index >= 0) stack.splice(index, 1)
  }
}

export const returnFocus = (node: Node | null, to: Element | null) => () => {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  const lost = !active || active === document.body || (node !== null && node.contains(active))
  if (to instanceof HTMLElement && to.isConnected && lost) to.focus()
}

const inertCounts = new WeakMap<HTMLElement, number>()

const isContentsBox = (element: HTMLElement) =>
  /\bcontents\b/.test(element.className) || (typeof getComputedStyle === 'function' && getComputedStyle(element).display === 'contents')

const inertRoot = (node: Node): HTMLElement | null => {
  let current = node instanceof HTMLElement ? node : node.parentElement
  while (current?.parentElement && isContentsBox(current.parentElement)) current = current.parentElement
  return current
}

export const inertOutside = (node: Node) => {
  const root = inertRoot(node)
  const parent = root?.parentElement
  if (!root || !parent) return () => {}
  const marked: HTMLElement[] = []
  for (const child of parent.children) {
    if (!(child instanceof HTMLElement) || child === root) continue
    const count = inertCounts.get(child) ?? 0
    if (count === 0 && child.inert) continue
    if (count === 0) child.inert = true
    inertCounts.set(child, count + 1)
    marked.push(child)
  }
  return () => {
    for (const child of marked) {
      const next = (inertCounts.get(child) ?? 1) - 1
      if (next <= 0) {
        inertCounts.delete(child)
        child.inert = false
      } else {
        inertCounts.set(child, next)
      }
    }
  }
}

export const modal = (node: Node, close: () => void, from: Element | null) => {
  const stops = [dismissible(close), inertOutside(node), returnFocus(node, from)]
  return () => disposeAll(stops)
}

interface PopupOptions {
  trigger?: Node | null
  overlay?: boolean
  keepOpen?: string
}

export const pressOutside = (inside: Node[], close: () => void, keepOpen?: string, capture = true) =>
  listen<PointerEvent>(document, 'pointerdown', ({ target }) => {
    if (!(target instanceof Node) || inside.some(node => node.contains(target))) return
    if (keepOpen && target instanceof Element && target.closest(keepOpen)) return
    close()
  }, { capture })

export const popupLayer = (node: Node, close: () => void, { trigger, overlay = true, keepOpen }: PopupOptions = {}) => {
  const stop = dismissible(close, { overlay })
  const outside = pressOutside(trigger ? [node, trigger] : [node], close, keepOpen, overlay)
  return () => {
    stop()
    outside()
  }
}
