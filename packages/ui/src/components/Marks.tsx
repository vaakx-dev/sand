import type { CSSProperties, ReactNode } from 'react'
import { useSandTheme } from './SandThemeProvider'

export type RunStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'stopped'

export type StatusTone = 'run' | 'success' | 'danger' | 'neutral'

export const runLooks: Record<RunStatus, { label: string; tone: StatusTone }> = {
  running: { label: 'Running', tone: 'run' },
  done: { label: 'Done', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Stopped', tone: 'neutral' },
  stopped: { label: 'Stopped', tone: 'neutral' },
}

export const statusLabel = (status: RunStatus) => runLooks[status].label

const dotTones: Record<StatusTone | 'accent' | 'warning' | 'merged', string> = {
  neutral: 'bg-neutral-600',
  accent: 'bg-accent-400',
  success: 'bg-success-400',
  warning: 'bg-warning-400',
  danger: 'bg-danger-400',
  merged: 'bg-violet-400',
  run: 'bg-success-400',
}

export function StatusDot({ tone, label, style }: { tone: keyof typeof dotTones; label?: string; style?: CSSProperties }) {
  return <span role={label ? 'status' : undefined} aria-label={label} className={`ui-status-dot ${dotTones[tone]}`} style={style} />
}

interface CheckMarkProps {
  checked: boolean
  decorative?: boolean
  children?: ReactNode
  className?: string
}

export function CheckMark({ checked, decorative, children, className = '' }: CheckMarkProps) {
  const fill = checked ? 'bg-accent-500 text-accent-950' : 'bg-neutral-900 text-transparent ring-1 ring-inset ring-neutral-700'
  return (
    <span
      role={decorative ? undefined : 'checkbox'}
      aria-checked={decorative ? undefined : checked}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm ${decorative ? fill : 'ui-check-mark'} ${className}`}
    >
      {children ?? (checked && '✓')}
    </span>
  )
}

export interface StatusMarkProps {
  status: RunStatus
  showLabel?: boolean
  size?: 'sm' | 'md'
  style?: CSSProperties
}

export function StatusMark({ status, showLabel = true, size = 'sm', style }: StatusMarkProps) {
  const { tokens } = useSandTheme()
  const { label, tone } = runLooks[status]

  const palette = {
    run: { dot: tokens.info, bg: tokens.infoBg, border: tokens.infoBorder, fg: tokens.info },
    success: { dot: tokens.success, bg: tokens.successBg, border: tokens.successBorder, fg: tokens.success },
    danger: { dot: tokens.danger, bg: tokens.dangerBg, border: tokens.dangerBorder, fg: tokens.danger },
    neutral: { dot: tokens.colorMuted, bg: tokens.backgroundHover, border: tokens.borderColor, fg: tokens.colorMuted },
  }[tone]

  if (!showLabel) {
    const dotSize = size === 'sm' ? 7 : 9
    return <StatusDot tone={tone} label={label} style={{ width: dotSize, height: dotSize, backgroundColor: palette.dot, ...style }} />
  }

  return (
    <span
      role="status"
      className="flex items-center self-start gap-1.5 rounded border"
      style={{ paddingInline: size === 'sm' ? 6 : 8, height: size === 'sm' ? 20 : 24, borderColor: palette.border, backgroundColor: palette.bg, ...style }}
    >
      <StatusDot tone={tone} style={{ width: 6, height: 6, backgroundColor: palette.dot }} />
      <span className="font-medium" style={{ fontSize: size === 'sm' ? 11 : 12, lineHeight: size === 'sm' ? '14px' : '16px', color: palette.fg }}>
        {label}
      </span>
    </span>
  )
}

const faceTile: Record<string, [hue: number, sat: number, light: number]> = {
  gold: [36, 38, 66],
  sky: [212, 24, 66],
  orange: [22, 26, 60],
  green: [140, 18, 60],
  red: [8, 20, 64],
  grey: [265, 12, 68],
}

export type FaceState = 'running' | 'waiting'

export interface FaceMarkProps {
  id: string
  tint?: string
  size?: 16 | 26 | 32
  state?: FaceState
  label?: string
  style?: CSSProperties
}

function hashId(value: string) {
  let result = 2166136261
  for (const char of value) {
    result ^= char.charCodeAt(0)
    result = Math.imul(result, 16777619)
  }
  return result >>> 0
}

function lookOf(id: string) {
  let seed = hashId(id) || 1
  const next = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) ^ (seed + Math.imul(seed ^ (seed >>> 7), 3266489917))) >>> 0
    return seed / 4294967296
  }
  const stretch = next() * 3
  const lean = next() * 2 - 1
  const tilt = next() * 2 - 1
  const blink = next() < 0.25
  return { stretch, lean, tilt, blink }
}

export function FaceMark({ id, tint = 'grey', size = 32, state, label, style }: FaceMarkProps) {
  const { tokens } = useSandTheme()
  const look = lookOf(id || 'bot')
  const found = faceTile[tint] ?? faceTile.grey!
  const fill = `hsl(${found[0]} ${found[1]}% ${found[2]}%)`
  const eyeY = 17
  const eye = look.lean
  const eyeRy = look.blink ? 0.7 : 2
  const top = 4 + look.stretch
  const blob = `M16 ${top.toFixed(1)} C${(24 + look.stretch).toFixed(1)} ${top.toFixed(1)} 28 10 28 18 C28 25 23 28 16 28 C9 28 4 25 4 18 C4 10 ${(8 - look.stretch).toFixed(1)} ${top.toFixed(1)} 16 ${top.toFixed(1)}Z`
  const dotColor = state === 'running' ? tokens.info : state === 'waiting' ? tokens.warning : undefined

  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{
        position: 'relative',
        display: 'inline-flex',
        flexShrink: 0,
        width: size,
        height: size,
        ...style,
      }}
    >
      <svg viewBox="0 0 32 32" width={size} height={size}>
        <path d={blob} fill={fill} />
        <ellipse cx={12.5 + eye} cy={eyeY} rx={1.6} ry={eyeRy} fill="#18181b" transform={`rotate(${look.tilt} 12.5 ${eyeY})`} />
        <ellipse cx={19.5 + eye} cy={eyeY} rx={1.6} ry={eyeRy} fill="#18181b" transform={`rotate(${look.tilt} 19.5 ${eyeY})`} />
      </svg>
      {dotColor ? (
        <span
          style={{
            pointerEvents: 'none',
            position: 'absolute',
            right: -1,
            bottom: -1,
            width: 9,
            height: 9,
            borderRadius: 9999,
            backgroundColor: dotColor,
            boxShadow: `0 0 0 2px ${tokens.neutral950}`,
          }}
        />
      ) : null}
    </span>
  )
}
