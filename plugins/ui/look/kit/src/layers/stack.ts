import { disposeAll, onWindow } from '@vaakx-dev/vrui'
import { onCloseRequest } from '../page/close-request'

interface OpenLayer {
  close: () => void
  overlay: boolean
}

const stack: OpenLayer[] = []

export const hasOpenLayer = (overlaysOnly = false) => stack.some(open => open.overlay || !overlaysOnly)

export const closeTopLayer = () => {
  const top = stack.at(-1)
  top?.close()
  return top !== undefined
}

export const dismissible = (owner: Node, close: () => void, { overlay = true } = {}) => {
  const entry: OpenLayer = { close, overlay }
  stack.push(entry)
  const stops = [
    onWindow<KeyboardEvent>(owner, 'keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || stack.at(-1) !== entry) return
      event.preventDefault()
      close()
    }),
    onCloseRequest(close),
  ]
  if (overlay) stops.push(onWindow(owner, 'popstate', close))
  return () => {
    disposeAll(stops)
    const index = stack.lastIndexOf(entry)
    if (index >= 0) stack.splice(index, 1)
  }
}

export const returnFocus = (node: Node, to: Element | null) => () => {
  const active = document.activeElement
  const lost = !active || active === document.body || node.contains(active)
  if (to instanceof HTMLElement && to.isConnected && lost) to.focus()
}

const inertCounts = new WeakMap<HTMLElement, number>()

const isContentsBox = (element: HTMLElement) =>
  /\bcontents\b/.test(element.className) || getComputedStyle(element).display === 'contents'

const inertRoot = (node: Node): HTMLElement | null => {
  let current = node instanceof HTMLElement ? node : node.parentElement
  while (current?.parentElement && isContentsBox(current.parentElement)) current = current.parentElement
  return current
}

const inertOutside = (node: Node) => {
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
  const stops = [dismissible(node, close), inertOutside(node), returnFocus(node, from)]
  return () => disposeAll(stops)
}
