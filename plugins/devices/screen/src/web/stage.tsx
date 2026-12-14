import { useComputed, listen, disposeAll } from '@sand/reactive'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ToolIcon } from './controls'
import { Icon } from '@sand/ui'
import { Smartphone } from 'lucide'
import { actionButton } from './controls'

interface OverlayBoxProps {
  ref: string
  title: string
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
  onTap: () => void
}

interface EmptyStateProps {
  heading: string
  summary: string
  children: ReactNode
}

interface StreamStageProps {
  ariaLabel: string
  compact?: boolean
  size: () => { width: number; height: number }
  connecting: () => boolean
  hasError: () => boolean
  errorText: () => string
  onRetry: () => void
  warning: () => string | undefined
  onDismissWarning: () => void
  badgeText: () => string | undefined
  surface: ReactNode
  overlay?: ReactNode
  onPointerDown: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
  onPointerUp: (event: PointerEvent) => void
  onPointerCancel: () => void
  onWheel: (event: WheelEvent) => void
  onKeyDown: (event: KeyboardEvent) => void
  onPaste: (event: ClipboardEvent) => void
}

export const overlayBox = ({ ref, title, leftPct, topPct, widthPct, heightPct, onTap }: OverlayBoxProps) => (
  <button
    key={ref}
    type="button"
    title={title}
    className="pointer-events-auto absolute border border-warning-400/80 bg-warning-400/10 hover:bg-warning-400/25"
    style={{ left: `${leftPct}%`, top: `${topPct}%`, width: `${widthPct}%`, height: `${heightPct}%` }}
    onClick={event => {
      event.stopPropagation()
      onTap()
    }}
  >
    <span
      className="absolute left-0 top-0 rounded bg-warning-400 px-1 text-xs leading-none font-semibold text-neutral-900 tabular-nums"
      style={{ transform: 'translateY(-100%)' }}
    >
      {ref}
    </span>
  </button>
)

export const emptyState = ({ heading, summary, children }: EmptyStateProps) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
    <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-800 text-neutral-200">
      <Icon node={Smartphone} size={24} />
    </span>
    <div className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-neutral-100">{heading}</span>
      <p className="w-64 text-xs text-neutral-400">{summary}</p>
    </div>
    {children}
  </div>
)
export const compactEmpty = (label: string) => <div className="flex flex-1 items-center justify-center text-xs text-neutral-500">{label}</div>

export function StreamStage(props: StreamStageProps) {
  const stage = useRef<HTMLDivElement>(null)
  const width = Math.max(
    1,
    useComputed(() => props.size().width),
  )
  const height = Math.max(
    1,
    useComputed(() => props.size().height),
  )
  const connecting = useComputed(props.connecting)
  const error = useComputed(() => (props.hasError() ? props.errorText() : undefined))
  const warning = useComputed(props.warning)
  const badge = useComputed(props.badgeText)
  useLayoutEffect(() => {
    const el = stage.current!
    const options = { passive: false }
    const stops = [
      listen(el, 'pointerdown', props.onPointerDown, options),
      listen(el, 'pointermove', props.onPointerMove, options),
      listen(el, 'pointerup', props.onPointerUp, options),
      listen(el, 'pointercancel', props.onPointerCancel, options),
      listen(el, 'wheel', props.onWheel, options),
      listen(el, 'keydown', props.onKeyDown, options),
      listen(el, 'paste', props.onPaste, options),
    ]
    return () => disposeAll(stops)
  }, [props])
  return (
    <div
      ref={stage}
      tabIndex={0}
      role="application"
      aria-label={props.ariaLabel}
      style={{ containerType: 'size' }}
      className="relative flex min-h-0 flex-1 touch-none cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950 outline-none focus-visible:ring-2 focus-visible:ring-neutral-600"
    >
      <div
        className="relative overflow-hidden"
        style={{ width: `min(100%, calc(100cqh * ${width} / ${height}))`, height: `min(100%, calc(100cqw * ${height} / ${width}))` }}
      >
        {props.surface}
        {props.overlay}
      </div>
      {connecting && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-950/70">
          <span className="rounded-md bg-neutral-900 px-2 py-1 text-xs text-neutral-200">Connecting stream…</span>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-neutral-950/85 p-3 text-center">
          <p className="text-xs text-danger-400">{error}</p>
          {actionButton({ label: 'Retry stream', onClick: props.onRetry })}
        </div>
      )}
      {warning && !props.compact && (
        <div className="absolute right-2 bottom-2 left-2 flex items-center justify-between gap-2 rounded-md border border-warning-500/40 bg-neutral-900/95 px-2 py-1.5 text-xs text-warning-300">
          <span className="min-w-0 flex-1">{warning}</span>
          <ToolIcon name="x" title="Dismiss warning" onClick={props.onDismissWarning} />
        </div>
      )}
      {badge && !props.compact && (
        <span className="pointer-events-none absolute top-2 right-2 rounded bg-neutral-900/85 px-1.5 py-1 text-xs leading-none font-medium text-neutral-400 tabular-nums">
          {badge}
        </span>
      )}
    </div>
  )
}
export const streamStage = (props: StreamStageProps) => <StreamStage {...props} />
