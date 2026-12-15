import { read } from '@sand/reactive'
import { FaceMark, type FaceState } from '@sand/ui'
import { duration } from '@sand/util'
import { useEffect, useRef, useState } from 'react'
import { icon, type IconName, type IconSize } from '../icons/lucide'
import { classes, content, live, type Child, type ClassValue, type Value } from '../live'
import { toneText, type Tone } from './tones'

export const botFace = (id: string, tint: string, size: 16 | 26 | 32 = 32, options: { label?: string; state?: FaceState } = {}) => (
  <FaceMark id={id} tint={tint} size={size} {...options} />
)

export const badge = (tone: Tone, ...children: Child[]) => (
  <span className={`inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap ${toneText[tone]}`}>{content(children)}</span>
)

const dotTones: Record<Tone, string> = {
  neutral: 'bg-neutral-600',
  accent: 'bg-accent-400',
  success: 'bg-success-400',
  warning: 'bg-warning-400',
  danger: 'bg-danger-400',
  merged: 'bg-violet-400',
  run: 'bg-success-400',
}
export const dot = (tone: Tone) => <span className={`ui-status-dot ${dotTones[tone]}`} />

export const spinner = (size: IconSize = 'sm') => (
  <span className="inline-flex shrink-0">
    <span className="inline-flex animate-spin motion-reduce:hidden">{icon('loader', size)}</span>
    <span className="hidden motion-reduce:inline-flex">{icon('working', size)}</span>
  </span>
)

function Clock({ start, ms, format }: { start: Value<number | undefined>; ms: number; format(ms: number): string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(timer)
  }, [ms])
  return live(() => {
    const at = read(start)
    return at ? format(Math.max(0, now - at)) : ''
  })
}

export const elapsed = (start: Value<number | undefined>) => (
  <span className="tabular-nums">
    <Clock start={start} ms={1000} format={duration} />
  </span>
)
const minute = 60_000

const shortAge = (ms: number) => {
  const minutes = Math.floor(ms / minute)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

export const age = (at: number) => (
  <span className="shrink-0 text-xs text-neutral-500 tabular-nums">
    <Clock start={at} ms={minute} format={shortAge} />
  </span>
)
export const chevron = (open: () => boolean, size: IconSize = 'sm') =>
  live(() => <span className={classes('inline-flex shrink-0', open() && 'rotate-90')}>{icon('right', size)}</span>)
export const starMark = (on: Value<boolean>, size: IconSize = 'md') =>
  live(() => (
    <span className={read(on) ? 'text-neutral-100' : 'text-neutral-500'} aria-hidden>
      {icon('star', size, read(on))}
    </span>
  ))
export const checkMark = (on: () => boolean, extra?: ClassValue) =>
  live(() => (
    <span
      className={classes(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm',
        on() ? 'bg-accent-500 text-accent-950' : 'bg-neutral-900 text-transparent ring-1 ring-inset ring-neutral-700',
        extra,
      )}
    >
      {icon('check', 'xs')}
    </span>
  ))

export const markerLine = ({ icon: glyph, tone = 'neutral' }: { icon?: IconName; tone?: Tone }, ...children: Child[]) => (
  <div className="my-3 flex items-center justify-center gap-2 text-xs text-neutral-500">
    {glyph && <span className={toneText[tone]}>{icon(glyph, 'sm')}</span>}
    {content(children)}
  </div>
)

export type StepState = 'done' | 'failed' | 'running' | 'waiting'
export const stepMark = (state: StepState) => {
  if (state === 'waiting') return dot('neutral')
  if (state === 'running') return <span className={toneText.run}>{spinner()}</span>
  return <span className={state === 'done' ? toneText.success : toneText.danger}>{icon(state === 'done' ? 'check' : 'x', 'sm')}</span>
}

function Shine({ children }: { children: Child[] }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [active, setActive] = useState(false)
  useEffect(() => {
    let visible = false
    const update = () => setActive(visible && !document.hidden)
    const observer = new IntersectionObserver(entries => {
      visible = entries.at(-1)?.isIntersecting ?? false
      update()
    })
    observer.observe(ref.current!)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return (
    <span className={active ? 'animate-shimmer' : ''} ref={ref}>
      {content(children)}
    </span>
  )
}
export const shine = (...children: Child[]) => <Shine>{children}</Shine>

export const statusLine = ({ mark, text, title }: { mark: Child; text: Child; title: Value<string> }, ...extra: Child[]) =>
  live(() => (
    <div className="flex min-w-0 items-center gap-2 text-xs text-neutral-500" title={read(title)}>
      {content(mark)}
      <span className="min-w-0 truncate">{content(text)}</span>
      {content(extra)}
    </div>
  ))
