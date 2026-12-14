import { effect } from '@sand/reactive'
import { DomBridge, mountReact, SandThemeProvider } from '@sand/ui'
import { useSyncExternalStore, type ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { styles } from '../styles'

const mode = () => (document.documentElement.style.colorScheme === 'light' ? 'light' : 'dark')
function watchMode(changed: () => void) {
  const observer = new MutationObserver(changed)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}
function Root({ content }: { content: ReactElement }) {
  const theme = useSyncExternalStore(watchMode, mode, mode)
  return (
    <SandThemeProvider mode={theme}>
      <style href="sand-usage" precedence="usage">
        {styles}
      </style>
      {content}
    </SandThemeProvider>
  )
}
export function render(host: HTMLElement, content: ReactElement) {
  return flushSync(() => mountReact(<Root content={content} />, host, { withProvider: false }))
}
export function Control({ build }: { build: () => Node }) {
  return (
    <DomBridge
      className="sand-kit-host"
      style={{ display: 'contents' }}
      mount={host =>
        effect(() => {
          host.replaceChildren(build())
        })
      }
    />
  )
}
