export interface ReactiveBridge {
  track?(signal: object): void
  notify?(signal: object): void
  dispose?(signal: object): void
  collectScope?<T>(fn: () => T): { value: T; dispose: () => void }
  observe?<T>(fn: () => T, onInvalidate: () => void): { value: T; dispose: () => void }
}

const bridges = new Set<ReactiveBridge>()

export function registerReactiveBridge(bridge: ReactiveBridge): () => void {
  bridges.add(bridge)
  return () => {
    bridges.delete(bridge)
  }
}

export function bridgeTrack(signal: object): void {
  for (const bridge of bridges) bridge.track?.(signal)
}

export function bridgeNotify(signal: object): void {
  for (const bridge of bridges) bridge.notify?.(signal)
}

export function bridgeDispose(signal: object): void {
  for (const bridge of bridges) bridge.dispose?.(signal)
}

export function bridgeCollectScope<T>(fn: () => T): { value: T; dispose: () => void } {
  const active = [...bridges].filter((bridge): bridge is ReactiveBridge & { collectScope: NonNullable<ReactiveBridge['collectScope']> } =>
    Boolean(bridge.collectScope),
  )
  if (!active.length) return { value: fn(), dispose: () => {} }
  const disposers: (() => void)[] = []
  const run = (index: number): T => {
    const bridge = active[index]
    if (!bridge) return fn()
    const result = bridge.collectScope(() => run(index + 1))
    disposers.push(result.dispose)
    return result.value
  }
  const value = run(0)
  return {
    value,
    dispose: () => {
      for (const stop of disposers.toReversed()) stop()
    },
  }
}

export function bridgeObserve<T>(fn: () => T, onInvalidate: () => void): { value: T; dispose: () => void } {
  const active = [...bridges].filter((bridge): bridge is ReactiveBridge & { observe: NonNullable<ReactiveBridge['observe']> } =>
    Boolean(bridge.observe),
  )
  if (!active.length) return { value: fn(), dispose: () => {} }
  const disposers: (() => void)[] = []
  const run = (index: number): T => {
    const bridge = active[index]
    if (!bridge) return fn()
    const result = bridge.observe(() => run(index + 1), onInvalidate)
    disposers.push(result.dispose)
    return result.value
  }
  const value = run(0)
  return {
    value,
    dispose: () => {
      for (const stop of disposers.toReversed()) stop()
    },
  }
}
