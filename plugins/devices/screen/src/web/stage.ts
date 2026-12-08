import type { Kit } from '@sand/ui-kit/contract'
import { button, div, p, show, span, type Child, type MaybeReactive } from '@vaakx-dev/vrui'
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
  kit: Kit
  heading: string
  summary: string
  children: Child[]
}

interface StreamStageProps {
  kit: Kit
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
  surface: Child
  overlay?: Child
  onPointerDown: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
  onPointerUp: (event: PointerEvent) => void
  onPointerCancel: () => void
  onWheel: (event: WheelEvent) => void
  onKeyDown: (event: KeyboardEvent) => void
  onPaste: (event: ClipboardEvent) => void
}

const overlayBox = ({ ref, title, leftPct, topPct, widthPct, heightPct, onTap }: OverlayBoxProps) =>
  button(
    {
      type: 'button',
      title,
      class: 'pointer-events-auto absolute border border-warning-400/80 bg-warning-400/10 hover:bg-warning-400/25',
      style: { left: `${leftPct}%`, top: `${topPct}%`, width: `${widthPct}%`, height: `${heightPct}%` },
      onClick: event => {
        event.stopPropagation()
        onTap()
      },
    },
    span(
      {
        class: 'absolute left-0 top-0 rounded bg-warning-400 px-1 text-xs leading-none font-semibold text-neutral-900 tabular-nums',
        style: { transform: 'translateY(-100%)' },
      },
      ref,
    ),
  )

const emptyState = ({ kit, heading, summary, children }: EmptyStateProps) =>
  div(
    { class: 'flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center' },
    span({ class: 'inline-flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-800 text-neutral-200' }, kit.icon('smartphone', 'lg')),
    div(
      { class: 'flex flex-col gap-1' },
      span({ class: 'text-xs font-semibold text-neutral-100' }, heading),
      p({ class: 'w-64 text-xs text-neutral-400' }, summary),
    ),
    ...children,
  )

const compactEmpty = (label: MaybeReactive<string>) =>
  div({ class: 'flex flex-1 items-center justify-center text-xs text-neutral-500' }, label)

const streamStage = (props: StreamStageProps) =>
  div(
    {
      tabIndex: 0,
      role: 'application',
      'aria-label': props.ariaLabel,
      class:
        'relative flex min-h-0 flex-1 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950 outline-none focus-visible:ring-2 focus-visible:ring-neutral-600',
      style: { containerType: 'size' },
      onPointerDown: props.onPointerDown,
      onPointerMove: props.onPointerMove,
      onPointerUp: props.onPointerUp,
      onPointerCancel: props.onPointerCancel,
      onWheel: props.onWheel,
      onKeyDown: props.onKeyDown,
      onPaste: props.onPaste,
    },
    div(
      {
        class: 'relative overflow-hidden',
        style: () => {
          const { width, height } = props.size()
          const w = Math.max(width, 1)
          const h = Math.max(height, 1)
          return {
            width: `min(100%, calc(100cqh * ${w} / ${h}))`,
            height: `min(100%, calc(100cqw * ${h} / ${w}))`,
          }
        },
      },
      props.surface,
      props.overlay,
    ),
    show(
      props.connecting,
      () =>
        div(
          { class: 'pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-950/70' },
          span({ class: 'rounded-md bg-neutral-900 px-2 py-1 text-xs text-neutral-200' }, 'Connecting stream…'),
        ),
    ),
    show(
      props.hasError,
      () =>
        div(
          { class: 'absolute inset-0 flex flex-col items-center justify-center gap-2 bg-neutral-950/85 p-3 text-center' },
          p({ class: 'text-xs text-danger-400' }, props.errorText),
          actionButton({ label: 'Retry stream', onClick: props.onRetry }),
        ),
    ),
    show(
      () => Boolean(props.warning()) && !props.compact,
      () =>
        div(
          {
            class:
              'absolute right-2 bottom-2 left-2 flex items-center justify-between gap-2 rounded-md border border-warning-500/40 bg-neutral-900/95 px-2 py-1.5 text-xs text-warning-300',
          },
          span({ class: 'min-w-0 flex-1' }, () => props.warning() ?? ''),
          props.kit.closeButton({ size: 'sm', title: 'Dismiss warning', onClick: props.onDismissWarning }),
        ),
    ),
    show(
      () => !props.compact && Boolean(props.badgeText()),
      () =>
        span(
          {
            class:
              'pointer-events-none absolute top-2 right-2 rounded bg-neutral-900/85 px-1.5 py-1 text-xs leading-none font-medium text-neutral-400 tabular-nums',
          },
          () => props.badgeText() ?? '',
        ),
    ),
  )

export { compactEmpty, emptyState, overlayBox, streamStage, type EmptyStateProps, type OverlayBoxProps, type StreamStageProps }
