import type { CSSProperties, ReactNode } from 'react'

export interface BarProps {
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

export function Bar({ className, style, children }: BarProps) {
  return (
    <header
      data-part="header"
      className={className}
      style={{
        display: 'flex',
        height: 48,
        minWidth: 0,
        flexShrink: 0,
        alignItems: 'center',
        gap: 4,
        paddingLeft: 8,
        paddingRight: 8,
        boxSizing: 'border-box',
        ...style,
      }}
    >
      {children}
    </header>
  )
}
