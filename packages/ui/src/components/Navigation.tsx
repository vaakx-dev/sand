import { Text, View } from '@tamagui/core'
import type { CSSProperties, ReactNode } from 'react'
import { MOTION_TRANSITION } from '../tamagui.config'
import { useSandTheme } from './SandThemeProvider'

export interface TabItem<T extends string = string> {
  value: T
  label: ReactNode
  disabled?: boolean
}

export interface TabsProps<T extends string = string> {
  items: readonly TabItem<T>[]
  value: T
  onValueChange: (value: T) => void
  style?: CSSProperties
}

export function Tabs<T extends string = string>({ items, value, onValueChange, style }: TabsProps<T>) {
  const { tokens } = useSandTheme()
  const enabled = items.filter(item => !item.disabled)

  const move = (current: T, delta: number) => {
    const index = enabled.findIndex(item => item.value === current)
    if (index < 0 || enabled.length === 0) return
    const next = enabled[(index + delta + enabled.length) % enabled.length]
    if (next) onValueChange(next.value)
  }

  return (
    <div
      role="tablist"
      style={{
        display: 'inline-flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        padding: 2,
        borderRadius: 6,
        backgroundColor: tokens.backgroundElevated,
        border: `1px solid ${tokens.borderColor}`,
        ...style,
      }}
    >
      {items.map(item => {
        const active = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={item.disabled}
            onClick={() => onValueChange(item.value)}
            onKeyDown={event => {
              if (event.key === 'ArrowRight') {
                event.preventDefault()
                move(item.value, 1)
              } else if (event.key === 'ArrowLeft') {
                event.preventDefault()
                move(item.value, -1)
              }
            }}
            style={{
              height: 26,
              padding: '0 10px',
              borderRadius: 4,
              border: 'none',
              backgroundColor: active ? tokens.backgroundHover : 'transparent',
              color: active ? tokens.color : tokens.colorMuted,
              fontSize: 12,
              lineHeight: 1,
              fontWeight: active ? 600 : 500,
              fontFamily: 'inherit',
              cursor: item.disabled ? 'not-allowed' : 'pointer',
              opacity: item.disabled ? 0.45 : 1,
              transition: `background-color ${MOTION_TRANSITION}, color ${MOTION_TRANSITION}`,
            }}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

export type BannerTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export interface BannerProps {
  tone?: BannerTone
  icon?: ReactNode
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  style?: CSSProperties
}

export function Banner({ tone = 'neutral', icon, title, children, action, onDismiss, style }: BannerProps) {
  const { tokens } = useSandTheme()
  const palette = {
    neutral: { bg: tokens.backgroundElevated, border: tokens.borderColorHover, fg: tokens.color, accent: tokens.colorMuted },
    info: { bg: tokens.infoBg, border: tokens.infoBorder, fg: tokens.color, accent: tokens.info },
    success: { bg: tokens.successBg, border: tokens.successBorder, fg: tokens.color, accent: tokens.success },
    warning: { bg: tokens.warningBg, border: tokens.warningBorder, fg: tokens.color, accent: tokens.warning },
    danger: { bg: tokens.dangerBg, border: tokens.dangerBorder, fg: tokens.color, accent: tokens.danger },
  }[tone]

  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      data-tone={tone}
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        borderRadius: 6,
        border: `1px solid ${palette.border}`,
        backgroundColor: palette.bg,
        color: palette.fg,
        ...style,
      }}
    >
      {icon ? <span style={{ display: 'inline-flex', color: palette.accent, flexShrink: 0 }}>{icon}</span> : null}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {title ? <div style={{ fontSize: 13, lineHeight: '18px', fontWeight: 600 }}>{title}</div> : null}
        {children ? <div style={{ fontSize: 12, lineHeight: '16px', color: tokens.colorSecondary }}>{children}</div> : null}
      </div>
      {action ?? null}
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          style={{
            border: 'none',
            background: 'transparent',
            color: tokens.colorMuted,
            cursor: 'pointer',
            padding: 4,
            lineHeight: 1,
          }}
        >
          ×
        </button>
      ) : null}
    </div>
  )
}

export interface ToastProps {
  tone?: BannerTone
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  style?: CSSProperties
}

export function Toast({ tone = 'neutral', title, description, action, onDismiss, style }: ToastProps) {
  return (
    <Banner
      tone={tone}
      title={title}
      action={action}
      onDismiss={onDismiss}
      style={{
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.32)',
        maxWidth: 360,
        ...style,
      }}
    >
      {description}
    </Banner>
  )
}

export interface ToastViewportProps {
  children: ReactNode
  style?: CSSProperties
}

export function ToastViewport({ children, style }: ToastViewportProps) {
  return (
    <div
      aria-live="polite"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 80,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        pointerEvents: 'none',
        ...style,
      }}
    >
      {children}
    </div>
  )
}

export interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  style?: CSSProperties
}

export function EmptyState({ icon, title, description, action, style }: EmptyStateProps) {
  const { tokens } = useSandTheme()
  return (
    <View
      flexDirection="column"
      alignItems="center"
      justifyContent="center"
      gap="$2"
      padding="$6"
      style={{ textAlign: 'center', ...style }}
    >
      {icon ? <View color={tokens.colorMuted}>{icon}</View> : null}
      <Text fontSize={14} lineHeight={20} fontWeight="600" color={tokens.color}>
        {title}
      </Text>
      {description ? (
        <Text fontSize={12} lineHeight={18} color={tokens.colorMuted} maxWidth={340}>
          {description}
        </Text>
      ) : null}
      {action ? <View marginTop="$1">{action}</View> : null}
    </View>
  )
}
