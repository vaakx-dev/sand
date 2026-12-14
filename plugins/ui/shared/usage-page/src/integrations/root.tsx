import { effect } from '@sand/reactive'
import { DomBridge, mountReact, SandThemeProvider } from '@sand/ui'
import { useSyncExternalStore, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { styles } from '../styles'

const mode = () => (document.documentElement.style.colorScheme === 'light' ? 'light' : 'dark')
function watchMode(changed: () => void) {
  const observer = new MutationObserver(changed)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}
interface Layout {
  content: ReactElement
  head: HTMLElement
  header: ReactElement
}
function Root({ content, head, header }: Layout) {
  const theme = useSyncExternalStore(watchMode, mode, mode)
  return (
    <SandThemeProvider mode={theme}>
      <style href="sand-usage" precedence="usage">
        {styles}
      </style>
      {createPortal(
        <div className="contents" data-usage-theme={theme}>
          {header}
        </div>,
        head,
      )}
      {content}
    </SandThemeProvider>
  )
}
export function render(host: HTMLElement, content: ReactElement, head: HTMLElement, header: ReactElement) {
  return mountReact(<Root content={content} head={head} header={header} />, host, { withProvider: false })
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
