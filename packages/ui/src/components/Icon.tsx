import { createElement, type CSSProperties } from 'react'

export type LucideIconNode = readonly (readonly [tag: string, attrs: Record<string, string | number | undefined>])[]

export interface IconProps {
  node: LucideIconNode
  size?: number
  strokeWidth?: number
  color?: string
  label?: string
  className?: string
  style?: CSSProperties
}

export function Icon({ node, size = 16, strokeWidth = 1.75, color = 'currentColor', label, className, style }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={className}
      style={{
        display: 'block',
        flexShrink: 0,
        ...style,
      }}
    >
      {node.map(([tag, attrs], index) => createElement(tag, { ...attrs, key: index }))}
    </svg>
  )
}
