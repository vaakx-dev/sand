import { collectScope, onRaf, onTimeout, sig, type Sig } from '@sand/reactive'

interface Curve {
  x1: number
  y1: number
  x2: number
  y2: number
  css: string
}

const SETTLE_MS = 300
const MIN_FLICK_MS = 140
const REST = 0.001
const SOLVE_STEPS = 12
const IDLE_MS = 80

const bezier = (x1: number, y1: number, x2: number, y2: number): Curve => ({
  x1,
  y1,
  x2,
  y2,
  css: `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`,
})

const SETTLE_CURVE = bezier(0.25, 0.1, 0.25, 1)
const FLICK_CURVE = bezier(0.22, 1, 0.36, 1)

const clamp = (value: number, low = 0, high = 1) => Math.min(Math.max(value, low), high)

const cubic = (first: number, second: number, parameter: number) =>
  (((1 - 3 * second + 3 * first) * parameter + (3 * second - 6 * first)) * parameter + 3 * first) * parameter

const evaluateCurve = ({ x1, y1, x2, y2 }: Curve, progress: number) => {
  const target = clamp(progress)
  if (target === 0 || target === 1) return target
  let low = 0
  let high = 1
  for (let step = 0; step < SOLVE_STEPS; step++) {
    const mid = (low + high) / 2
    if (cubic(x1, x2, mid) < target) low = mid
    else high = mid
  }
  return cubic(y1, y2, (low + high) / 2)
}

const flickDuration = (distance: number, velocity: number) =>
  Math.round(clamp(Math.min(SETTLE_MS * Math.sqrt(distance), (distance / velocity) * 1.5), MIN_FLICK_MS, SETTLE_MS))

const wait = (fn: () => void, ms: number) => collectScope(() => onTimeout(fn, ms)).value
const nextFrame = (frame: () => void) => collectScope(() => onRaf(frame)).value

export class Slide {
  readonly #position: Sig<number>
  readonly #visual: Sig<number>
  readonly #moving: Sig<boolean>
  readonly #timing: Sig<string>
  #from: number
  #target: number
  #curve: Curve = SETTLE_CURVE
  #startedAt = 0
  #durationMs = 0
  #held = false
  #stop: (() => void) | undefined
  readonly #rested: (at: number) => void

  constructor(at: number, rested: (at: number) => void = () => {}) {
    const start = clamp(at)
    this.#position = sig(start)
    this.#visual = sig(start)
    this.#moving = sig(false)
    this.#timing = sig('')
    this.#from = start
    this.#target = start
    this.#rested = rested
  }

  at() {
    if (!this.#held && this.#stop !== undefined && this.#durationMs > 0) {
      const progress = clamp((performance.now() - this.#startedAt) / this.#durationMs)
      return this.#from + (this.#target - this.#from) * evaluateCurve(this.#curve, progress)
    }
    return this.#position.get()
  }

  visual() {
    return this.#visual.get()
  }

  shown() {
    return this.#position.get() > 0 || this.#visual.get() > 0
  }

  moving() {
    return this.#moving.get()
  }

  transition(property: string) {
    const timing = this.#timing.get()
    return timing ? `${property} ${timing}` : 'none'
  }

  hold(at: number) {
    const next = clamp(at)
    this.#halt()
    this.#held = true
    this.#from = next
    this.#durationMs = 0
    this.#timing.set('')
    this.#moving.set(true)
    this.#position.set(next)
    this.#visual.set(next)
  }

  release(velocity: number) {
    this.#held = false
    this.#animate(velocity)
  }

  aim(target: number) {
    this.#target = clamp(target)
    if (!this.#held) this.#animate(0)
  }

  place(at: number) {
    const next = clamp(at)
    this.#halt()
    this.#held = false
    this.#from = next
    this.#target = next
    this.#durationMs = 0
    this.#timing.set('')
    this.#moving.set(false)
    this.#position.set(next)
    this.#visual.set(next)
  }

  #halt() {
    this.#stop?.()
    this.#stop = undefined
  }

  #animate(velocity: number) {
    const current = this.at()
    const delta = this.#target - current
    const distance = Math.abs(delta)
    if (distance < REST) return this.#settle()
    const flick = delta * velocity > 0
    const curve = flick ? FLICK_CURVE : SETTLE_CURVE
    const duration = flick ? flickDuration(distance, Math.abs(velocity)) : SETTLE_MS
    this.#halt()
    this.#from = current
    this.#curve = curve
    this.#startedAt = performance.now()
    this.#durationMs = duration
    this.#moving.set(true)
    this.#timing.set(`${duration}ms ${curve.css}`)
    this.#position.set(current)
    this.#visual.set(this.#target)
    this.#stop = wait(() => this.#settle(), duration)
  }

  #settle() {
    this.#halt()
    this.#from = this.#target
    this.#durationMs = 0
    this.#timing.set('')
    this.#position.set(this.#target)
    this.#visual.set(this.#target)
    this.#moving.set(false)
    this.#rested(this.#target)
  }
}

export interface SwipeTrack {
  move(dx: number): void
  end(velocity: number): void
}

export interface Drag {
  move(x: number, time: number): void
  end(time: number, x?: number): void
  cancel(): void
}

export function followDrag(swipe: SwipeTrack, startX: number, startTime: number): Drag {
  let lastX = startX
  let lastTime = startTime
  let speed: number | undefined
  let pending: number | undefined
  let stopFrame: (() => void) | undefined

  const flush = () => {
    stopFrame = undefined
    if (pending === undefined) return
    const delta = pending
    pending = undefined
    swipe.move(delta)
  }

  const sample = (x: number, time: number) => {
    const elapsed = Math.max(time - lastTime, 1)
    const velocity = (x - lastX) / elapsed
    speed = speed === undefined || elapsed > IDLE_MS ? velocity : 0.8 * speed + 0.2 * velocity
    lastX = x
    lastTime = time
    pending = x - startX
  }

  return {
    move(x, time) {
      sample(x, time)
      if (!stopFrame) stopFrame = nextFrame(flush)
    },
    cancel() {
      stopFrame?.()
      swipe.move(0)
      swipe.end(0)
    },
    end(time, x = lastX) {
      if (x !== lastX) sample(x, time)
      stopFrame?.()
      flush()
      swipe.end(time - lastTime > IDLE_MS ? 0 : speed ?? 0)
    },
  }
}
