import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { MOTION_TRANSITION } from '../tamagui.config'
import { useSandTheme } from './SandThemeProvider'

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  iconRight?: ReactNode
  loading?: boolean
  children?: ReactNode
}

const HEIGHT_BY_SIZE: Record<ButtonSize, number> = {
  sm: 28,
  md: 32,
  lg: 38,
}

const PAD_BY_SIZE: Record<ButtonSize, string> = {
  sm: '0 8px',
  md: '0 12px',
  lg: '0 14px',
}

const FONT_BY_SIZE: Record<ButtonSize, number> = {
  sm: 12,
  md: 13,
  lg: 14,
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size = 'md', icon, iconRight, loading = false, disabled, children, style, type = 'button', ...rest },
  ref,
) {
  const { tokens } = useSandTheme()
  const isDisabled = Boolean(disabled || loading)

  const palette = {
    default: {
      backgroundColor: tokens.backgroundHover,
      color: tokens.color,
      borderColor: tokens.borderColorHover,
    },
    primary: {
      backgroundColor: tokens.accentBg,
      color: tokens.accentColor,
      borderColor: 'transparent',
    },
    ghost: {
      backgroundColor: 'transparent',
      color: tokens.colorSecondary,
      borderColor: 'transparent',
    },
    danger: {
      backgroundColor: tokens.dangerBg,
      color: tokens.danger,
      borderColor: tokens.dangerBorder,
    },
  }[variant]

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      data-variant={variant}
      data-size={size}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        height: HEIGHT_BY_SIZE[size],
        minWidth: HEIGHT_BY_SIZE[size],
        padding: PAD_BY_SIZE[size],
        borderRadius: size === 'sm' ? 4 : 6,
        border: `1px solid ${palette.borderColor}`,
        backgroundColor: palette.backgroundColor,
        color: palette.color,
        fontSize: FONT_BY_SIZE[size],
        lineHeight: 1,
        fontWeight: variant === 'primary' ? 600 : 500,
        fontFamily: 'inherit',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        opacity: isDisabled ? 0.5 : 1,
        transition: `background-color ${MOTION_TRANSITION}, border-color ${MOTION_TRANSITION}, color ${MOTION_TRANSITION}, opacity ${MOTION_TRANSITION}`,
        whiteSpace: 'nowrap',
        userSelect: 'none',
        ...style,
      }}
      {...rest}
    >
      {icon ? <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</span> : null}
      {children ? <span style={{ display: 'inline-flex', alignItems: 'center' }}>{children}</span> : null}
      {iconRight ? <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{iconRight}</span> : null}
    </button>
  )
})

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon' | 'iconRight'> {
  icon: ReactNode
  label: string
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = 'ghost', size = 'md', style, ...rest },
  ref,
) {
  const dim = HEIGHT_BY_SIZE[size]
  return (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      aria-label={label}
      title={rest.title ?? label}
      style={{
        width: dim,
        height: dim,
        padding: 0,
        ...style,
      }}
      {...rest}
    >
      {icon}
    </Button>
  )
})
