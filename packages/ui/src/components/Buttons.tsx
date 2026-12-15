import type { ComponentPropsWithRef, ReactNode } from 'react'

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'plain' | 'control'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  iconRight?: ReactNode
  loading?: boolean
}

const controlSizes: Record<ButtonSize, string> = {
  sm: 'ui-pill ui-touch-target h-6 px-2 text-xs touch:min-h-8 touch:px-3',
  md: 'ui-control ui-touch-target h-8 px-3 text-sm touch:min-h-8',
  lg: 'ui-control ui-touch-target h-8 px-3 text-sm touch:min-h-10',
}

export function Button({ variant = 'default', size = 'md', icon, iconRight, loading, disabled, children, className = '', type = 'button', ...props }: ButtonProps) {
  const plain = variant === 'plain' || variant === 'control'
  const base = plain ? 'cursor-pointer outline-none disabled:pointer-events-none disabled:text-neutral-500' : 'ui-button'
  const control = variant === 'control' ? `inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap text-sm transition-colors duration-150 ${controlSizes[size]}` : ''
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-variant={plain ? undefined : variant}
      data-size={plain ? undefined : size}
      className={`${base} ${control} ${className}`}
      {...props}
    >
      {icon && <span className="inline-flex items-center justify-center">{icon}</span>}
      {plain ? children : children && <span className="inline-flex items-center">{children}</span>}
      {iconRight && <span className="inline-flex items-center justify-center">{iconRight}</span>}
    </button>
  )
}

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon' | 'iconRight'> {
  icon: ReactNode
  label: string
}

export function IconButton({ icon, label, variant = 'ghost', className = '', ...props }: IconButtonProps) {
  return <Button variant={variant} aria-label={label} title={label} className={`ui-icon-button ${className}`} {...props}>{icon}</Button>
}
