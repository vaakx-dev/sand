import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react'
import { Button } from './Buttons'

export type BannerTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export interface BannerProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
  tone?: BannerTone
  icon?: ReactNode
  title?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  dismissButton?: ReactNode
  below?: ReactNode
  wrap?: boolean
}

export function Banner({ tone = 'neutral', icon, title, children, action, onDismiss, dismissButton, below, wrap, className = '', ...props }: BannerProps) {
  const alert = tone === 'danger' || (!wrap && tone === 'warning')
  const look = wrap ? 'flex flex-col gap-2 rounded-lg bg-neutral-800 px-3 py-2 text-sm text-neutral-100' : 'ui-banner'
  const body = (
    <>
      {icon && <span className={wrap ? 'inline-flex h-6 shrink-0 items-center' : 'inline-flex shrink-0'}>{icon}</span>}
      <div className={wrap ? 'flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-2' : 'contents'}>
        <div className={wrap ? 'flex min-w-0 grow flex-col' : 'flex min-w-0 flex-1 flex-col gap-0.5'}>
          {title && <div className={wrap ? 'flex min-h-6 items-center leading-5 wrap-anywhere' : 'ui-banner-title'}>{title}</div>}
          {children && <div className={wrap ? 'wrap-anywhere whitespace-pre-wrap' : 'text-xs text-neutral-200'}>{children}</div>}
        </div>
        {action}
      </div>
      {dismissButton ?? (onDismiss && <Button variant="plain" aria-label="Dismiss" onClick={onDismiss} className="p-1 leading-none text-neutral-400">×</Button>)}
    </>
  )
  return (
    <div role={alert ? 'alert' : 'status'} data-tone={tone} className={`${look} ${className}`} {...props}>
      {wrap ? <div className="flex items-start gap-2">{body}</div> : body}
      {below && <div className="flex flex-col pl-6">{below}</div>}
    </div>
  )
}

export interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  style?: CSSProperties
  inline?: boolean
}

export function EmptyState({ icon, title, description, action, inline, style }: EmptyStateProps) {
  const look = inline ? 'flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm text-neutral-400' : 'flex flex-col items-center justify-center gap-2 p-6 text-center'
  return (
    <div className={look} style={style}>
      {icon && <div className="text-neutral-400">{icon}</div>}
      <span className={inline ? 'min-w-0' : 'text-sm font-semibold text-neutral-100'}>{title}</span>
      {description && <span className="text-xs text-neutral-400" style={{ lineHeight: '18px', maxWidth: 340 }}>{description}</span>}
      {inline ? action : action && <div className="mt-1">{action}</div>}
    </div>
  )
}
