import { collectScope, derive, disposeAll, scoped } from '@sand/reactive'
import type { ReactElement } from 'react'
import type { UsageBody } from '../contract'

const tag = 'sand-usage-slot'
export const loadRoot = () => import('./root')

type Connect = (host: HTMLElement) => void
function slot(connect: Connect) {
  if (!customElements.get(tag))
    customElements.define(
      tag,
      class extends HTMLElement {
        connect!: Connect
        stop?: () => void
        connectedCallback() {
          queueMicrotask(() => {
            if (!this.isConnected || this.stop) return
            const { scope } = collectScope(() => this.connect(this))
            this.stop = () => disposeAll(scope)
          })
        }
        disconnectedCallback() {
          queueMicrotask(() => {
            if (this.isConnected) return
            this.stop?.()
            this.stop = undefined
          })
        }
      },
    )
  return Object.assign(document.createElement(tag), { connect })
}

export function outlet(current: () => UsageBody | undefined) {
  return slot(host => {
    const body = derive(current)
    const show = () => {
      const build = body.get()
      if (build) host.replaceChildren(build())
    }
    scoped(body.subscribe(show))
    scoped(() => host.replaceChildren())
    show()
  })
}

export function mount(content: () => Promise<ReactElement>, report: (error: unknown) => void) {
  return slot(host => {
    let disposed = false
    let unmount: (() => void) | undefined
    scoped(() => {
      disposed = true
      unmount?.()
    })
    void Promise.all([content(), loadRoot()])
      .then(([element, { render }]) => {
        if (!disposed) unmount = render(host, element)
      })
      .catch(report)
  })
}
