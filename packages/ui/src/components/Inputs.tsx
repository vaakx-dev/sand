import {
  forwardRef,
  useEffect,
  useRef,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import { MOTION_TRANSITION } from '../tamagui.config'
import { useSandTheme } from './SandThemeProvider'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  leading?: ReactNode
  trailing?: ReactNode
  invalid?: boolean
  containerStyle?: CSSProperties
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { leading, trailing, invalid = false, disabled, style, containerStyle, ...rest },
  ref,
) {
  const { tokens } = useSandTheme()
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        height: 32,
        padding: '0 10px',
        borderRadius: 6,
        border: `1px solid ${invalid ? tokens.dangerBorder : tokens.borderColorHover}`,
        backgroundColor: tokens.backgroundElevated,
        color: tokens.color,
        opacity: disabled ? 0.5 : 1,
        transition: `border-color ${MOTION_TRANSITION}, background-color ${MOTION_TRANSITION}`,
        ...containerStyle,
      }}
    >
      {leading ? <span style={{ display: 'inline-flex', alignItems: 'center', color: tokens.colorMuted }}>{leading}</span> : null}
      <input
        ref={ref}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        style={{
          flex: 1,
          minWidth: 0,
          height: '100%',
          border: 'none',
          outline: 'none',
          background: 'transparent',
          color: tokens.color,
          fontSize: 13,
          lineHeight: '18px',
          fontFamily: 'inherit',
          ...style,
        }}
        {...rest}
      />
      {trailing ? <span style={{ display: 'inline-flex', alignItems: 'center', color: tokens.colorMuted }}>{trailing}</span> : null}
    </div>
  )
})

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
  autoGrow?: boolean
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { invalid = false, autoGrow = false, disabled, style, value, onChange, ...rest },
  ref,
) {
  const { tokens } = useSandTheme()
  const innerRef = useRef<HTMLTextAreaElement | null>(null)

  const assignRef = (node: HTMLTextAreaElement | null) => {
    innerRef.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }

  useEffect(() => {
    if (!autoGrow || !innerRef.current) return
    innerRef.current.style.height = 'auto'
    innerRef.current.style.height = `${innerRef.current.scrollHeight}px`
  }, [autoGrow, value])

  return (
    <textarea
      ref={assignRef}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      value={value}
      onChange={onChange}
      style={{
        width: '100%',
        minHeight: 72,
        padding: '8px 10px',
        borderRadius: 6,
        border: `1px solid ${invalid ? tokens.dangerBorder : tokens.borderColorHover}`,
        backgroundColor: tokens.backgroundElevated,
        color: tokens.color,
        fontSize: 13,
        lineHeight: '18px',
        fontFamily: 'inherit',
        outline: 'none',
        resize: autoGrow ? 'none' : 'vertical',
        opacity: disabled ? 0.5 : 1,
        transition: `border-color ${MOTION_TRANSITION}`,
        ...style,
      }}
      {...rest}
    />
  )
})

export interface SwitchProps {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  label?: string
  style?: CSSProperties
}

export function Switch({ checked, onCheckedChange, disabled = false, label, style }: SwitchProps) {
  const { tokens } = useSandTheme()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        width: 34,
        height: 20,
        padding: 2,
        borderRadius: 9999,
        border: `1px solid ${checked ? tokens.accentBg : tokens.borderColorHover}`,
        backgroundColor: checked ? tokens.accentBg : tokens.backgroundHover,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: `background-color ${MOTION_TRANSITION}, border-color ${MOTION_TRANSITION}`,
        ...style,
      }}
    >
      <span
        style={{
          width: 14,
          height: 14,
          borderRadius: 9999,
          backgroundColor: checked ? tokens.accentColor : tokens.colorMuted,
          transform: `translateX(${checked ? 14 : 0}px)`,
          transition: `transform ${MOTION_TRANSITION}, background-color ${MOTION_TRANSITION}`,
        }}
      />
    </button>
  )
}
