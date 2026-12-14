import { useCallback, useRef, useSyncExternalStore } from 'react'
import { effect, untrack, type Derive, type Sig } from './core'

export interface ReadableSignal<T> {
  get(): T
  subscribe?(listener: () => void): () => void
}

export function useSignal<T>(source: Sig<T> | Derive<T> | ReadableSignal<T>): T {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof source.subscribe === 'function') return source.subscribe(onStoreChange)
      let initialized = false
      return effect(() => {
        source.get()
        if (initialized) onStoreChange()
        initialized = true
      })
    },
    [source],
  )
  const getSnapshot = useCallback(() => untrack(() => source.get()), [source])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useComputed<T>(compute: () => T): T {
  const computeRef = useRef(compute)
  computeRef.current = compute

  const cacheRef = useRef<{ initialized: boolean; value: T }>({ initialized: false, value: undefined as T })

  const subscribe = useCallback((onStoreChange: () => void) => {
    let mounted = false
    return effect(() => {
      const next = computeRef.current()
      const changed = !cacheRef.current.initialized || !Object.is(cacheRef.current.value, next)
      cacheRef.current = { initialized: true, value: next }
      if (mounted && changed) onStoreChange()
      mounted = true
    })
  }, [])

  const getSnapshot = useCallback(() => {
    const next = untrack(() => computeRef.current())
    if (!cacheRef.current.initialized || !Object.is(cacheRef.current.value, next)) {
      cacheRef.current = { initialized: true, value: next }
    }
    return cacheRef.current.value
  }, [])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
