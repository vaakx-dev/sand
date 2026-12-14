import { forwardRef, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { MOTION_TRANSITION } from '../tamagui.config'
import { useSandTheme } from './SandThemeProvider'

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  gap?: number
  align?: CSSProperties['alignItems']
  justify?: CSSProperties['justifyContent']
  wrap?: boolean
}

export const Row = forwardRef<HTMLDivElement, RowProps>(function Row(
  { gap = 8, align = 'center', justify = 'flex-start', wrap = false, style, ...rest },
  ref,
) {
  return (
    <div
      ref={ref}
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: align,
        justifyContent: justify,
        flexWrap: wrap ? 'wrap' : 'nowrap',
        gap,
        minWidth: 0,
        ...style,
      }}
      {...rest}
    />
  )
})

export interface ListRowProps {
  title: ReactNode
  subtitle?: ReactNode
  leading?: ReactNode
  trailing?: ReactNode
  active?: boolean
  disabled?: boolean
  onClick?: () => void
  style?: CSSProperties
}

export function ListRow({ title, subtitle, leading, trailing, active = false, disabled = false, onClick, style }: ListRowProps) {
  const { tokens } = useSandTheme()
  const interactive = Boolean(onClick) && !disabled

  return (
    <div
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-current={active ? 'true' : undefined}
      aria-disabled={disabled || undefined}
      data-active={active ? 'true' : undefined}
      onClick={disabled ? undefined : onClick}
      onKeyDown={
        interactive
          ? event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onClick?.()
              }
            }
          : undefined
      }
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 36,
        padding: '6px 10px',
        borderRadius: 6,
        backgroundColor: active ? tokens.backgroundHover : 'transparent',
        color: tokens.color,
        opacity: disabled ? 0.5 : 1,
        cursor: interactive ? 'pointer' : 'default',
        transition: `background-color ${MOTION_TRANSITION}`,
        minWidth: 0,
        ...style,
      }}
    >
      {leading ? <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>{leading}</span> : null}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ fontSize: 13, lineHeight: '18px', fontWeight: active ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </div>
        {subtitle ? (
          <div style={{ fontSize: 12, lineHeight: '16px', color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {subtitle}
          </div>
        ) : null}
      </div>
      {trailing ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>{trailing}</span> : null}
    </div>
  )
}

export interface WorkRowProps {
  title: ReactNode
  meta?: ReactNode
  mark?: ReactNode
  trailing?: ReactNode
  active?: boolean
  onClick?: () => void
  style?: CSSProperties
}

export function WorkRow({ title, meta, mark, trailing, active = false, onClick, style }: WorkRowProps) {
  const { tokens } = useSandTheme()
  return (
    <ListRow
      leading={mark}
      title={title}
      subtitle={meta}
      trailing={trailing}
      active={active}
      onClick={onClick}
      style={{
        minHeight: 40,
        border: active ? `1px solid ${tokens.borderColorHover}` : '1px solid transparent',
        ...style,
      }}
    />
  )
}

export interface SettingsRowProps {
  label: ReactNode
  description?: ReactNode
  control: ReactNode
  style?: CSSProperties
}

export function SettingsRow({ label, description, control, style }: SettingsRowProps) {
  const { tokens } = useSandTheme()
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        minHeight: 44,
        padding: '10px 12px',
        ...style,
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ fontSize: 13, lineHeight: '18px', fontWeight: 500, color: tokens.color }}>{label}</div>
        {description ? (
          <div style={{ fontSize: 12, lineHeight: '16px', color: tokens.colorMuted }}>{description}</div>
        ) : null}
      </div>
      <div style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center' }}>{control}</div>
    </div>
  )
}

export interface CheckRowProps {
  label: ReactNode
  description?: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  style?: CSSProperties
}

export function CheckRow({ label, description, checked, disabled = false, onChange, style }: CheckRowProps) {
  const { tokens } = useSandTheme()
  return (
    <ListRow
      title={label}
      subtitle={description}
      active={checked}
      disabled={disabled}
      onClick={disabled ? undefined : () => onChange(!checked)}
      trailing={
        <span
          role="checkbox"
          aria-checked={checked}
          style={{
            width: 16,
            height: 16,
            borderRadius: 4,
            border: `1px solid ${checked ? tokens.accentBg : tokens.borderColorHover}`,
            backgroundColor: checked ? tokens.accentBg : 'transparent',
            color: tokens.accentColor,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 11,
            fontWeight: 700,
            transition: `background-color ${MOTION_TRANSITION}, border-color ${MOTION_TRANSITION}`,
          }}
        >
          {checked ? '✓' : null}
        </span>
      }
      style={style}
    />
  )
}

export interface SectionProps {
  title?: ReactNode
  meta?: ReactNode
  action?: ReactNode
  children: ReactNode
  style?: CSSProperties
}

export function Section({ title, meta, action, children, style }: SectionProps) {
  const { tokens } = useSandTheme()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
      {title || meta || action ? (
        <Row justify="space-between" align="center" style={{ padding: '0 2px' }}>
          <Row gap={8} align="baseline">
            {title ? (
              <span
                style={{
                  fontSize: 11,
                  lineHeight: '16px',
                  fontWeight: 500,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                  color: tokens.colorMuted,
                }}
              >
                {title}
              </span>
            ) : null}
            {meta ? (
              <span style={{ fontSize: 11, lineHeight: '14px', color: tokens.colorSubtle }}>
                {meta}
              </span>
            ) : null}
          </Row>
          {action ?? null}
        </Row>
      ) : null}
      <div
        style={{
          borderRadius: 8,
          border: `1px solid ${tokens.borderColor}`,
          backgroundColor: tokens.backgroundElevated,
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
    </div>
  )
}
