import { Facet } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { collectScope, disposeAll, sig, type Disposer } from '@sand/reactive'
import type { ReactNode, ReactPortal } from 'react'
import { createPortal } from 'react-dom'

const disposers = new WeakMap<HTMLElement, Disposer>()

export const widgets = Facet.define<ReturnType<typeof editorWidgets>>()

export function editorWidgets() {
  const portals = sig<ReactPortal[]>([])
  let key = 0
  const add = (host: HTMLElement, content: ReactNode) => {
    const portal = createPortal(content, host, String(++key))
    portals.update(current => [...current, portal])
    return () => portals.update(current => current.filter(item => item !== portal))
  }
  return { portals, add }
}

export function drawWidget(view: EditorView, tag: 'div' | 'span', draw: (host: HTMLElement) => ReactNode) {
  const host = document.createElement(tag)
  const { value, scope } = collectScope(() => draw(host))
  const remove = view.state.facet(widgets)[0]!.add(host, value)
  disposers.set(host, () => {
    remove()
    disposeAll(scope)
  })
  return host
}

export function removeWidget(host: HTMLElement) {
  disposers.get(host)?.()
  disposers.delete(host)
}
