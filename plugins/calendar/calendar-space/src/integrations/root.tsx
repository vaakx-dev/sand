import { effect } from '@sand/reactive'
import { DomBridge, useSandTheme } from '@sand/ui'
import type { ReactNode } from 'react'

export function Surface({ children }: { children: ReactNode }) {
  const { mode } = useSandTheme()
  return <div className="contents" data-sand-theme={mode}>{children}</div>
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
