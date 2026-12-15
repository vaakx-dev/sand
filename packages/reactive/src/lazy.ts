import { pageBuild } from '@sand/devices-contract'
import type { Context } from 'drydock'
import { sig, untrack, type Sig } from './core'

type Lazy<T> = () => T | Promise<T>

type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed' }

const LOADING = { state: 'loading' } as const

const FAILED = { state: 'failed' } as const

const failed = async (ctx: Context, error: unknown) => {
  const sameBuild = (await ctx.get(pageBuild)?.current()) ?? true
  if (sameBuild) ctx.report(error)
}

const lazyValues = <T>(ctx: Context) => {
  const slots = new Map<Lazy<T>, Sig<Loaded<T>>>()

  const attempt = (load: Lazy<T>, slot: Sig<Loaded<T>>) => {
    const result = untrack(load)
    if (!(result instanceof Promise)) return slot.set({ state: 'ready', value: result })
    slot.set(LOADING)
    void result.then(
      value => slot.set({ state: 'ready', value }),
      (error: unknown) => {
        slot.set(FAILED)
        void failed(ctx, error)
      },
    )
  }

  const created = (load: Lazy<T>) => {
    const slot = sig<Loaded<T>>(LOADING)
    slots.set(load, slot)
    attempt(load, slot)
    return slot
  }

  const loaded = (load: Lazy<T>) => (slots.get(load) ?? created(load)).get()

  ctx.effect(() => () => {
    for (const slot of slots.values()) slot.dispose()
    slots.clear()
  })

  return {
    value(load: Lazy<T>) {
      const found = loaded(load)
      return found.state === 'ready' ? found.value : undefined
    },
    settled: (load: Lazy<T>) => loaded(load).state !== 'loading',
    prefetch(load: Lazy<T>) {
      const slot = slots.get(load)
      if (!slot) return void created(load)
      if (untrack(() => slot.get()).state === 'failed') attempt(load, slot)
    },
    forget(load: Lazy<T>) {
      slots.get(load)?.dispose()
      slots.delete(load)
    },
  }
}

type LazyValues<T> = ReturnType<typeof lazyValues<T>>

const lazyValue = <T>(ctx: Context, load: Lazy<T>) => {
  const values = lazyValues<T>(ctx)
  return {
    value: () => values.value(load),
    settled: () => values.settled(load),
    prefetch: () => values.prefetch(load),
  }
}

export { lazyValue, lazyValues, type Lazy, type LazyValues }
