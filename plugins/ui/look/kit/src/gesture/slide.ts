import { collectScope, onTimeout, sig, type Sig } from '@vaakx-dev/vrui'

const BASE_MS = 380
const MIN_SETTLE_MS = 300
const MIN_FLICK_MS = 140
const MAX_MS = 420
const REST = 0.001
const EASE = 'cubic-bezier(0.25, 0.9, 0.35, 1)'

const clamp = (value: number, low = 0, high = 1) => Math.min(Math.max(value, low), high)

const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 2

const settleDuration = (distance: number, velocity: number, toward: boolean) => {
  const base = BASE_MS * Math.sqrt(distance)
  if (toward && velocity > 0) return Math.round(clamp(Math.min(base, (distance / velocity) * 1.5), MIN_FLICK_MS, MAX_MS))
  return Math.round(clamp(base, MIN_SETTLE_MS, MAX_MS))
}

const wait = (fn: () => void, ms: number) => collectScope(() => onTimeout(fn, ms)).value

class Slide {
  readonly #position: Sig<number>
  readonly #visual: Sig<number>
  readonly #moving: Sig<boolean>
  readonly #transitionMs: Sig<number>
  #from: number
  #target: number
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
    this.#transitionMs = sig(0)
    this.#from = start
    this.#target = start
    this.#rested = rested
  }

  at() {
    if (!this.#held && this.#stop !== undefined && this.#durationMs > 0) {
      const progress = clamp((performance.now() - this.#startedAt) / this.#durationMs)
      return this.#from + (this.#target - this.#from) * easeOut(progress)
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
    const ms = this.#transitionMs.get()
    return ms > 0 ? `${property} ${ms}ms ${EASE}` : 'none'
  }

  hold(at: number) {
    const next = clamp(at)
    this.#halt()
    this.#held = true
    this.#from = next
    this.#durationMs = 0
    this.#transitionMs.set(0)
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
    this.#transitionMs.set(0)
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
    const toward = delta * velocity > 0
    const duration = settleDuration(distance, Math.abs(velocity), toward)
    this.#halt()
    this.#from = current
    this.#startedAt = performance.now()
    this.#durationMs = duration
    this.#moving.set(true)
    this.#transitionMs.set(duration)
    this.#position.set(current)
    this.#visual.set(this.#target)
    this.#stop = wait(() => this.#settle(), duration)
  }

  #settle() {
    this.#halt()
    this.#from = this.#target
    this.#durationMs = 0
    this.#transitionMs.set(0)
    this.#position.set(this.#target)
    this.#visual.set(this.#target)
    this.#moving.set(false)
    this.#rested(this.#target)
  }
}

export { Slide }
