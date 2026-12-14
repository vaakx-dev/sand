export interface ReactiveBridge {
  track?(signal: object): void
  notify?(signal: object): void
  dispose?(signal: object): void
  collectScope?<T>(fn: () => T): { value: T; dispose: () => void }
  observe?<T>(fn: () => T, onInvalidate: () => void): { value: T; dispose: () => void }
  untrack?<T>(fn: () => T): T
}

const bridges: ReactiveBridge[] = []
const noop = () => {}

export function registerReactiveBridge(bridge: ReactiveBridge): () => void {
  bridges.push(bridge)
  return () => {
    const index = bridges.indexOf(bridge)
    if (index >= 0) bridges.splice(index, 1)
  }
}

export function bridgeTrack(signal: object): void {
  const len = bridges.length
  if (len === 0) return
  if (len === 1) {
    bridges[0]!.track?.(signal)
    return
  }
  for (let i = 0; i < len; i++) bridges[i]!.track?.(signal)
}

export function bridgeNotify(signal: object): void {
  const len = bridges.length
  if (len === 0) return
  if (len === 1) {
    bridges[0]!.notify?.(signal)
    return
  }
  for (let i = 0; i < len; i++) bridges[i]!.notify?.(signal)
}

export function bridgeDispose(signal: object): void {
  const len = bridges.length
  if (len === 0) return
  if (len === 1) {
    bridges[0]!.dispose?.(signal)
    return
  }
  for (let i = 0; i < len; i++) bridges[i]!.dispose?.(signal)
}

export function bridgeCollectScope<T>(fn: () => T): { value: T; dispose: () => void } {
  const len = bridges.length
  if (len === 0) return { value: fn(), dispose: noop }
  if (len === 1) {
    const collect = bridges[0]!.collectScope
    return collect ? collect(fn) : { value: fn(), dispose: noop }
  }
  const disposers: (() => void)[] = []
  const run = (index: number): T => {
    if (index >= len) return fn()
    const collect = bridges[index]!.collectScope
    if (!collect) return run(index + 1)
    const result = collect(() => run(index + 1))
    disposers.push(result.dispose)
    return result.value
  }
  const value = run(0)
  return {
    value,
    dispose: () => {
      for (let i = disposers.length - 1; i >= 0; i--) disposers[i]!()
    },
  }
}

export function bridgeObserve<T>(fn: () => T, onInvalidate: () => void): { value: T; dispose: () => void } {
  const len = bridges.length
  if (len === 0) return { value: fn(), dispose: noop }
  if (len === 1) {
    const observe = bridges[0]!.observe
    return observe ? observe(fn, onInvalidate) : { value: fn(), dispose: noop }
  }
  const disposers: (() => void)[] = []
  const run = (index: number): T => {
    if (index >= len) return fn()
    const observe = bridges[index]!.observe
    if (!observe) return run(index + 1)
    const result = observe(() => run(index + 1), onInvalidate)
    disposers.push(result.dispose)
    return result.value
  }
  const value = run(0)
  return {
    value,
    dispose: () => {
      for (let i = disposers.length - 1; i >= 0; i--) disposers[i]!()
    },
  }
}

export function bridgeUntrack<T>(fn: () => T): T {
  const len = bridges.length
  if (len === 0) return fn()
  if (len === 1) {
    const u = bridges[0]!.untrack
    return u ? u(fn) : fn()
  }
  const run = (index: number): T => {
    if (index >= len) return fn()
    const u = bridges[index]!.untrack
    return u ? u(() => run(index + 1)) : run(index + 1)
  }
  return run(0)
}
