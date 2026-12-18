import { clock, read } from '@sand/reactive'
import { CheckMark, FaceMark, StatusDot, type FaceState } from '@sand/ui'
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

export const dot = (tone: Tone) => <StatusDot tone={tone} />

const visibleMarks = new Map<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | undefined

function useVisibleMark() {
  const ref = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const node = ref.current!
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) visibleMarks.get(entry.target)?.(entry.intersectionRatio > 0)
    }, { threshold: 0.001 })
    visibleMarks.set(node, setVisible)
    observer.observe(node)
    return () => {
      observer?.unobserve(node)
      visibleMarks.delete(node)
      if (!visibleMarks.size) {
        observer?.disconnect()
        observer = undefined
      }
    }
  }, [])
  return { ref, visible }
}

function useAnimation() {
  const { ref, visible } = useVisibleMark()
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (!visible) return
    const update = () => setHidden(document.hidden)
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [visible])
  return { ref, active: visible && !hidden }
}

function Spinner({ size }: { size: IconSize }) {
  const { ref, active } = useAnimation()
  return (
    <span ref={ref} className="inline-flex shrink-0">
      <span className="inline-flex animate-spin motion-reduce:hidden" style={{ animationPlayState: active ? 'running' : 'paused' }}>{icon('loader', size)}</span>
      <span className="hidden motion-reduce:inline-flex">{icon('working', size)}</span>
    </span>
  )
}

export const spinner = (size: IconSize = 'sm') => <Spinner size={size} />

function Clock({ start, ms, format }: { start: Value<number | undefined>; ms: number; format(ms: number): string }) {
  const { ref, visible } = useVisibleMark()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!visible) return
    const time = clock(ms)
    setNow(time.get())
    return time.subscribe(() => setNow(time.get()))
  }, [visible, ms])
  return <span ref={ref} className="tabular-nums">{live(() => {
    const at = read(start)
    return at ? format(Math.max(0, now - at)) : ''
  })}</span>
}

export const elapsed = (start: Value<number | undefined>) => <Clock start={start} ms={1000} format={duration} />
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
  live(() => <CheckMark decorative checked={on()} className={classes(extra)}>{icon('check', 'xs')}</CheckMark>)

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
  const { ref, active } = useAnimation()
  const label = content(children)
  return (
    <span className={active ? 'animate-shimmer' : ''} ref={ref}>
      {label}
      {active && <span aria-hidden="true"><span>{label}</span></span>}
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
