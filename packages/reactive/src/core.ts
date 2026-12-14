import { bridgeDispose, bridgeNotify, bridgeObserve, bridgeTrack, bridgeUntrack } from './bridge'
import { disposeAll, enterScope, exitScope, registerInScope } from './scope'

let activeEffect: Effect | null = null
let batchDepth = 0
let notificationDepth = 0
let effectDepth = 0
let flushing = false
const deriveQueue = new Set<Effect>()
const effectQueue = new Set<Effect>()

function throwErrors(errors: unknown[], message: string): void {
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, message)
}

function takeFirst(queue: Set<Effect>): Effect {
  const item = queue.values().next().value as Effect
  queue.delete(item)
  return item
}

function flushQueue(): void {
  if (flushing || batchDepth || notificationDepth || effectDepth) return
  const errors: unknown[] = []
  flushing = true
  try {
    while (deriveQueue.size || effectQueue.size) {
      const queue = deriveQueue.size ? deriveQueue : effectQueue
      const next = takeFirst(queue)
      try {
        next.run()
      } catch (error) {
        errors.push(error)
      }
    }
  } finally {
    flushing = false
  }
  throwErrors(errors, 'reactive: multiple updates failed')
}

function enqueue(target: Effect, derived: boolean): void {
  ;(derived ? deriveQueue : effectQueue).add(target)
  flushQueue()
}

function dequeue(target: Effect): void {
  deriveQueue.delete(target)
  effectQueue.delete(target)
}

export type Cleanup = (() => void) | void
export type SignalListener = () => void
export type ReactiveValue<T> = Sig<T> | Derive<T> | (() => T)

export function resolve<T>(value: T | ReactiveValue<T>): T {
  if (value instanceof Sig || value instanceof Derive) return value.get()
  if (typeof value === 'function') return (value as () => T)()
  return value
}

export function read(value: Condition): boolean
export function read<T>(value: T | ReactiveValue<T>): T
export function read(value: boolean | ReactiveValue<boolean> | Condition): boolean
export function read<T>(value: T | ReactiveValue<T> | Condition): T | boolean {
  return value instanceof Condition ? value.get() : resolve(value)
}

export function isReactive(value: unknown): value is ReactiveValue<unknown> {
  return value instanceof Sig || value instanceof Derive || typeof value === 'function'
}

export function untrack<T>(fn: () => T): T {
  const prev = activeEffect
  activeEffect = null
  try {
    return bridgeUntrack(fn)
  } finally {
    activeEffect = prev
  }
}

export class Effect {
  private fn: () => Cleanup
  private cleanup: Cleanup = undefined
  private deps = new Set<Sig<unknown>>()
  private scopeDisposers: (() => void)[] = []
  private disposed = false
  private running = false
  private derived: boolean

  constructor(fn: () => Cleanup, trackScope = true, derived = false) {
    this.fn = fn
    this.derived = derived
    this.run()
    if (trackScope) registerInScope(() => this.dispose())
  }

  private releaseOwned(scope: (() => void)[], cleanup: Cleanup): void {
    const errors: unknown[] = []
    const prev = activeEffect
    activeEffect = null
    try {
      try {
        disposeAll(scope)
      } catch (error) {
        errors.push(error)
      }
      if (cleanup) {
        try {
          cleanup()
        } catch (error) {
          errors.push(error)
        }
      }
    } finally {
      activeEffect = prev
    }
    throwErrors(errors, 'reactive: multiple effect cleanups failed')
  }

  private drainOwned(): void {
    const scope = this.scopeDisposers
    const cleanup = this.cleanup
    this.scopeDisposers = []
    this.cleanup = undefined
    this.releaseOwned(scope, cleanup)
  }

  private clearDeps(): void {
    for (const dep of this.deps) dep.unsub(this)
    this.deps.clear()
  }

  private restoreDeps(oldDeps: Set<Sig<unknown>>): void {
    this.clearDeps()
    for (const dep of oldDeps) {
      this.deps.add(dep)
      dep.sub(this)
    }
  }

  private execute(): void {
    const oldDeps = new Set(this.deps)
    this.running = true
    try {
      this.clearDeps()
      try {
        this.drainOwned()
      } catch (error) {
        if (!this.disposed) this.restoreDeps(oldDeps)
        throw error
      }
      if (this.disposed) return

      const prev = activeEffect
      activeEffect = this
      enterScope()

      let cleanup: Cleanup = undefined
      let scope: (() => void)[] = []
      const errors: unknown[] = []

      try {
        const observed = bridgeObserve(this.fn, () => this.notify())
        cleanup = observed.value
        registerInScope(observed.dispose)
      } catch (error) {
        errors.push(error)
      } finally {
        try {
          scope = exitScope()
        } catch (error) {
          errors.push(error)
        } finally {
          activeEffect = prev
        }
      }

      if (errors.length || this.disposed) {
        this.clearDeps()
        if (!this.disposed) this.restoreDeps(oldDeps)
        try {
          this.releaseOwned(scope, errors.length ? undefined : cleanup)
        } catch (error) {
          errors.push(error)
        }
        throwErrors(errors, 'reactive: effect execution and cleanup failed')
        return
      }

      this.cleanup = cleanup
      this.scopeDisposers = scope
    } finally {
      this.running = false
    }
  }

  run(): void {
    if (this.disposed || this.running) return
    const errors: unknown[] = []
    effectDepth++
    try {
      this.execute()
    } catch (error) {
      errors.push(error)
    } finally {
      effectDepth--
    }
    try {
      flushQueue()
    } catch (error) {
      errors.push(error)
    }
    throwErrors(errors, 'reactive: effect and scheduled updates failed')
  }

  addDep(signal: Sig<unknown>): void {
    this.deps.add(signal)
  }

  removeDep(signal: Sig<unknown>): void {
    this.deps.delete(signal)
  }

  notify(): void {
    if (this.disposed || this.running) return
    enqueue(this, this.derived)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    dequeue(this)
    this.clearDeps()
    this.drainOwned()
  }
}

export function effect(fn: () => Cleanup): () => void {
  const created = new Effect(fn)
  return () => created.dispose()
}

export function batch(fn: () => void): void {
  const errors: unknown[] = []
  batchDepth++
  try {
    fn()
  } catch (error) {
    errors.push(error)
  } finally {
    batchDepth--
  }
  try {
    flushQueue()
  } catch (error) {
    errors.push(error)
  }
  throwErrors(errors, 'reactive: batch and scheduled updates failed')
}

export class Sig<T> {
  protected _val: T
  private subs = new Set<Effect>()
  private listeners = new Set<SignalListener>()

  constructor(value: T) {
    this._val = value
  }

  get(): T {
    bridgeTrack(this)
    if (activeEffect) {
      this.subs.add(activeEffect)
      activeEffect.addDep(this)
    }
    return this._val
  }

  protected setRaw(value: T): void {
    if (Object.is(this._val, value)) return
    this._val = value
    this.notify()
  }

  set(value: T): void {
    this.setRaw(value)
  }

  update(fn: (value: T) => T): void {
    this.set(fn(this._val))
  }

  sub(target: Effect): void {
    this.subs.add(target)
  }

  unsub(target: Effect): void {
    this.subs.delete(target)
  }

  subscribe(listener: SignalListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  notify(): void {
    notificationDepth++
    try {
      for (const subscriber of Array.from(this.subs)) subscriber.notify()
      for (const listener of Array.from(this.listeners)) listener()
      bridgeNotify(this)
    } finally {
      notificationDepth--
    }
    flushQueue()
  }

  dispose(): void {
    for (const subscriber of this.subs) subscriber.removeDep(this)
    this.subs.clear()
    this.listeners.clear()
    bridgeDispose(this)
  }

  map<U>(fn: (value: T) => U): Derive<U> {
    return derive(() => fn(this.get()))
  }

  eq(value: T | ReactiveValue<T>): Condition {
    return new Condition(derive(() => Object.is(this.get(), resolve(value))))
  }

  toggle(this: Sig<boolean>): () => void {
    return () => this.set(!this._val)
  }

  setter(value: T | ReactiveValue<T>): () => void {
    return () => this.set(resolve(value))
  }

  fromInput(): (event: Event) => void {
    return event => this.set((event.target as HTMLInputElement).value as unknown as T)
  }

  prop<K extends keyof T>(key: K): Derive<T[K]> {
    return derive(() => this.get()[key])
  }

  or<F>(fallback: F): Derive<NonNullable<T> | F> {
    return derive(() => (this.get() ?? fallback) as NonNullable<T> | F)
  }

  index<E>(this: Sig<readonly E[]>, idx: number | Sig<number>): Derive<E | undefined> {
    return derive(() => {
      const i = idx instanceof Sig ? idx.get() : idx
      return this.get()[i]
    })
  }

  filter<E, Q>(this: Sig<readonly E[]>, query: Sig<Q>, fn: (item: E, query: Q) => boolean): Derive<E[]> {
    return derive(() => {
      const value = query.get()
      return this.get().filter(item => fn(item, value))
    })
  }
}

export interface Derive<T> {
  (): T
  get(): T
  subscribe(listener: SignalListener): () => void
  dispose(): void
  map<U>(fn: (value: T) => U): Derive<U>
  eq(value: T | ReactiveValue<T>): Condition
  prop<K extends keyof T>(key: K): Derive<T[K]>
  or<F>(fallback: F): Derive<NonNullable<T> | F>
}

export class Derive<T> {
  private _inner!: Sig<T>
  private _effect!: Effect

  constructor(fn: () => T) {
    let initialized = false
    const inner = new Sig<T>(undefined as T)
    const computed = new Effect(
      () => {
        const next = fn()
        if (!initialized) {
          initialized = true
          inner.set(next)
        } else {
          inner.set(next)
        }
      },
      false,
      true,
    )
    const callable = (() => inner.get()) as Derive<T>
    Object.setPrototypeOf(callable, new.target.prototype)
    callable._inner = inner
    callable._effect = computed
    registerInScope(() => callable.dispose())
    return callable
  }

  get(): T {
    return this._inner.get()
  }

  subscribe(listener: SignalListener): () => void {
    return this._inner.subscribe(listener)
  }

  dispose(): void {
    this._effect.dispose()
    this._inner.dispose()
  }

  map<U>(fn: (value: T) => U): Derive<U> {
    return derive(() => fn(this.get()))
  }

  eq(value: T | ReactiveValue<T>): Condition {
    return new Condition(derive(() => Object.is(this.get(), resolve(value))))
  }

  prop<K extends keyof T>(key: K): Derive<T[K]> {
    return derive(() => this.get()[key])
  }

  or<F>(fallback: F): Derive<NonNullable<T> | F> {
    return derive(() => (this.get() ?? fallback) as NonNullable<T> | F)
  }
}

export class Condition {
  private source: Derive<boolean>

  constructor(source: Derive<boolean>) {
    this.source = source
  }

  get(): boolean {
    return this.source.get()
  }

  not(): Condition {
    return new Condition(derive(() => !this.get()))
  }

  and(other: Condition | ReactiveValue<boolean>): Condition {
    return new Condition(derive(() => this.get() && read(other)))
  }

  or(other: Condition | ReactiveValue<boolean>): Condition {
    return new Condition(derive(() => this.get() || read(other)))
  }

  dispose(): void {
    this.source.dispose()
  }
}

export function sig<T>(value: T): Sig<T> {
  return new Sig(value)
}

export function derive<T>(fn: () => T): Derive<T> {
  return new Derive(fn)
}
