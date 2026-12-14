import { effect } from '@sand/reactive'
import { DomBridge, useSandTheme } from '@sand/ui'
import type { ReactNode } from 'react'
import { styles } from '../styles'

export function Surface({ children }: { children: ReactNode }) {
  const { mode } = useSandTheme()
  return (
    <div style={{ display: 'contents' }} data-calendar-theme={mode}>
      <style href="sand-calendar" precedence="calendar">
        {styles}
      </style>
      {children}
    </div>
  )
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
