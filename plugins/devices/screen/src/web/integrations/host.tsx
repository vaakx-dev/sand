import { mountReact, SandThemeProvider } from '@sand/ui'
import { useSyncExternalStore, type ReactElement } from 'react'
import { deviceStyles } from './styles'

const tag = 'sand-device-view'
const theme = () => (document.documentElement.style.colorScheme === 'light' ? 'light' : 'dark')
const watchTheme = (changed: () => void) => {
  const observer = new MutationObserver(changed)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}

function DeviceRoot({ content }: { content: ReactElement }) {
  const mode = useSyncExternalStore(watchTheme, theme, theme)
  return (
    <SandThemeProvider mode={mode}>
      <style href="sand-device-styles" precedence="devices">
        {deviceStyles}
      </style>
      {content}
    </SandThemeProvider>
  )
}

export function reactView(content: ReactElement) {
  if (!customElements.get(tag)) {
    customElements.define(
      tag,
      class extends HTMLElement {
        content!: ReactElement
        unmount?: () => void

        connectedCallback() {
          this.unmount ??= mountReact(<DeviceRoot content={this.content} />, this, { withProvider: false })
        }

        disconnectedCallback() {
          queueMicrotask(() => {
            if (this.isConnected) return
            this.unmount?.()
            this.unmount = undefined
          })
        }
      },
    )
  }
  return Object.assign(document.createElement(tag), { content })
}
