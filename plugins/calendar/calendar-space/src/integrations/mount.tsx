import type { ReactElement } from 'react'
const tag = 'sand-calendar-slot'
export const loadRoot = () => import('./root')
export function mount(content: ReactElement) {
  if (!customElements.get(tag))
    customElements.define(
      tag,
      class extends HTMLElement {
        content!: ReactElement
        stop?: () => void
        connectedCallback() {
          void loadRoot().then(({ render }) => {
            if (this.isConnected) this.stop ??= render(this, this.content)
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
  return Object.assign(document.createElement(tag), { content })
}
