import { collectScope, derive, disposeAll, scoped } from '@sand/reactive'
import type { ReactElement } from 'react'
import type { Control } from './root'
export type Page = () => Promise<{ main: ReactElement; action?: ReactElement }>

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

export function outlet(current: () => Page | undefined, header: (control: typeof Control, action?: ReactElement) => ReactElement, report: (error: unknown) => void) {
  const head = slot(() => {})
  const main = slot(host => {
    const body = derive(current)
    let dispose = () => {}
    const show = () => {
      const build = body.get()
      if (!build) return
      dispose()
      const { value, scope } = collectScope(build)
      let disposed = false
      let unmount: (() => void) | undefined
      dispose = () => {
        disposed = true
        unmount?.()
        disposeAll(scope)
      }
      void Promise.all([value, loadRoot()])
        .then(([page, { render, Control }]) => {
          if (!disposed) unmount = render(host, page.main, head, header(Control, page.action))
        })
        .catch(report)
    }
    scoped(body.subscribe(show))
    scoped(() => dispose())
    show()
  })
  return { head, main }
}
