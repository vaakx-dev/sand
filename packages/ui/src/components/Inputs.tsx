import { useEffect, useImperativeHandle, useRef, type ComponentPropsWithRef, type CSSProperties, type ReactNode } from 'react'

export interface InputProps extends ComponentPropsWithRef<'input'> {
  leading?: ReactNode
  trailing?: ReactNode
  invalid?: boolean
  containerStyle?: CSSProperties
  appearance?: 'sm' | 'md' | 'search' | 'bare'
}

const fieldLook = 'ui-input w-full min-w-0 px-3 text-neutral-100 outline-none placeholder:text-neutral-500'
const inputLooks = {
  sm: `${fieldLook} h-8 text-sm touch:min-h-8 touch:text-base`,
  md: `${fieldLook} h-10 text-base`,
  search: 'min-w-0 flex-1 bg-transparent text-base text-neutral-100 outline-none placeholder:text-neutral-500 md:text-sm touch:text-base',
  bare: '',
}

export function Input({ leading, trailing, invalid, containerStyle, appearance, className = '', ...props }: InputProps) {
  const look = appearance ? inputLooks[appearance] : 'min-w-0 flex-1'
  const input = <input aria-invalid={invalid || undefined} className={`${look} ${className}`} {...props} />
  if (appearance) return input
  return (
    <div className="ui-entry flex h-8 items-center gap-1.5 px-2.5" style={containerStyle}>
      {leading && <span className="inline-flex items-center text-neutral-400">{leading}</span>}
      {input}
      {trailing && <span className="inline-flex items-center text-neutral-400">{trailing}</span>}
    </div>
  )
}

export interface TextAreaProps extends ComponentPropsWithRef<'textarea'> {
  invalid?: boolean
  autoGrow?: boolean
  appearance?: 'control'
}

export function TextArea({ invalid, autoGrow, appearance, ref, value, className = '', ...props }: TextAreaProps) {
  const inner = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(ref, () => inner.current!, [])
  useEffect(() => {
    if (!autoGrow || !inner.current) return
    inner.current.style.height = 'auto'
    inner.current.style.height = `${inner.current.scrollHeight}px`
  }, [autoGrow, value])
  const look = appearance === 'control'
    ? `${fieldLook} block resize-none py-2 text-base leading-relaxed md:text-sm touch:text-base`
    : `ui-entry w-full ${autoGrow ? 'resize-none' : 'resize-y'}`
  return (
    <textarea
      ref={inner}
      aria-invalid={invalid || undefined}
      value={value}
      className={`${look} ${className}`}
      {...props}
    />
  )
}

export interface SwitchProps extends Omit<ComponentPropsWithRef<'button'>, 'onClick'> {
  checked: boolean
  onCheckedChange?: (checked: boolean) => void
  label?: string
  touch?: boolean
}

export function Switch({ checked, onCheckedChange, label, touch, className = '', ...props }: SwitchProps) {
  const look = touch
    ? `ui-touch-target group shrink-0 disabled:pointer-events-none disabled:opacity-40 ${checked ? 'justify-end' : 'justify-start'}`
    : 'ui-switch-compact relative items-center'
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onCheckedChange && (() => onCheckedChange(!checked))}
      className={`ui-switch inline-flex cursor-pointer ${look} ${className}`}
      {...props}
    >
      <span className="ui-switch-thumb" />
    </button>
  )
}
