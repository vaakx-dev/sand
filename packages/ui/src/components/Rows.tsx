import { type ComponentPropsWithRef, type CSSProperties, type ReactNode } from 'react'
import { CheckMark } from './Marks'
import { useSandTheme } from './SandThemeProvider'

export interface RowProps extends ComponentPropsWithRef<'div'> {
  gap?: number
  align?: CSSProperties['alignItems']
  justify?: CSSProperties['justifyContent']
  wrap?: boolean
}

export function Row({ gap = 8, align = 'center', justify = 'flex-start', wrap, style, ...rest }: RowProps) {
  return (
    <div
      style={{ display: 'flex', minWidth: 0, alignItems: align, justifyContent: justify, flexWrap: wrap ? 'wrap' : 'nowrap', gap, ...style }}
      {...rest}
    />
  )
}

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

export function RowContent({ title, subtitle, leading, trailing, overline }: Pick<ListRowProps, 'title' | 'subtitle' | 'leading' | 'trailing'> & { overline?: ReactNode }) {
  return (
    <>
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        {overline}
        {title}
        {subtitle}
      </span>
      {trailing}
    </>
  )
}

export function ListRow({ title, subtitle, leading, trailing, active, disabled, onClick, style }: ListRowProps) {
  const interactive = onClick && !disabled
  return (
    <div
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-current={active || undefined}
      aria-disabled={disabled || undefined}
      data-active={active || undefined}
      onClick={disabled ? undefined : onClick}
      onKeyDown={event => {
        if (interactive && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onClick()
        }
      }}
      className="ui-list-row flex min-w-0 items-center gap-2.5 text-neutral-100"
      style={style}
    >
      <RowContent
        leading={leading && <span className="inline-flex shrink-0 items-center">{leading}</span>}
        title={<span className="truncate" style={{ fontSize: 13, lineHeight: '18px', fontWeight: active ? 600 : 400 }}>{title}</span>}
        subtitle={subtitle && <span className="mt-0.5 truncate text-xs text-neutral-400">{subtitle}</span>}
        trailing={trailing && <span className="inline-flex shrink-0 items-center gap-1.5">{trailing}</span>}
      />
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

export interface SettingsRowProps extends ComponentPropsWithRef<'div'> {
  label: ReactNode
  description?: ReactNode
  control: ReactNode
  leading?: ReactNode
  reset?: ReactNode
  openLabel?: (label: ReactNode) => ReactNode
  wrap?: boolean
}

export function SettingsRow({ label, description, control, leading, reset, openLabel, wrap, className = '', ...props }: SettingsRowProps) {
  const text = (
    <div className={wrap ? 'ui-settings-label flex flex-col' : 'flex min-w-0 flex-1 flex-col gap-0.5'}>
      <div className="flex min-w-0 items-center gap-1">
        <div className={wrap ? 'ui-settings-title min-w-0' : 'ui-setting-name text-neutral-100'}>{label}</div>
        {reset}
      </div>
      {description && <div className={wrap ? 'ui-settings-desc' : 'text-xs text-neutral-400'}>{description}</div>}
    </div>
  )
  return (
    <div className={`flex items-center ${wrap ? 'ui-settings-row flex-wrap' : 'ui-setting justify-between gap-4'} ${className}`} {...props}>
      {leading}
      {openLabel ? openLabel(text) : text}
      {control && <div className={wrap ? 'ml-auto flex max-w-full shrink-0 flex-wrap items-center gap-2' : 'inline-flex shrink-0 items-center'}>{control}</div>}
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
  return (
    <ListRow
      title={label}
      subtitle={description}
      active={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      trailing={<CheckMark checked={checked} />}
      style={style}
    />
  )
}

export interface SectionProps extends Omit<ComponentPropsWithRef<'section'>, 'title'> {
  title?: ReactNode
  meta?: ReactNode
  action?: ReactNode
  reset?: ReactNode
  divided?: boolean
  children: ReactNode
}

export function Section({ title, meta, action, reset, divided, children, className = '', ...props }: SectionProps) {
  return (
    <section className={`flex flex-col ${divided ? 'min-w-0' : 'gap-2'} ${className}`} {...props}>
      {(title || meta || action) && (
        <div className={divided ? 'mb-1.5 flex min-w-0 items-center gap-2 px-1' : 'flex min-w-0 items-center justify-between px-0.5'}>
          <div className={divided ? 'flex min-w-0 flex-1 flex-col gap-px' : 'flex min-w-0 items-baseline gap-2'}>
            {title && (
              <div className="flex min-w-0 items-center gap-1">
                <h2 className={divided ? 'ui-section-head min-w-0 text-neutral-400' : 'ui-section-title text-neutral-400'}>{title}</h2>
                {reset}
              </div>
            )}
            {meta && <p className={divided ? 'ui-section-meta text-neutral-500' : 'ui-section-note text-neutral-500'}>{meta}</p>}
          </div>
          {divided && action ? <span className="flex shrink-0 items-center gap-2">{action}</span> : action}
        </div>
      )}
      <div className={divided ? 'ui-panel ui-divider-list flex min-w-0 flex-col overflow-hidden bg-neutral-950' : 'overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950'}>
        {children}
      </div>
    </section>
  )
}
