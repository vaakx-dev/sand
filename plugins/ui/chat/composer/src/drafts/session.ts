import { wireHello } from '@sand/devices-contract'
import type { KeyVal } from '@sand/util/keyval'
import { draftStarted, type DraftTarget } from '@sand/web-client/contract'
import { batch, effect, onTimeout, untrack } from '@sand/reactive'
import type { ComposerContext } from '../context'
import type { DraftStore, Drafts } from '../contract'
import type { Model } from '../model'
import { createListed } from './listed'
import { reconnected } from './reconnected'
import { createStore, isBlank, type Kept, type Saved } from './store'

interface Key {
  id: string
  target?: DraftTarget
}

const keyOf = (ctx: ComposerContext, id: string | undefined): Key | undefined => {
  if (id) return { id }
  const target = ctx.threads.drafting()
  return target && { id: target.id, target }
}

export const draftSession = (ctx: ComposerContext, model: Model, remote: () => DraftStore | undefined, local: KeyVal<Kept>, switched: () => void) => {
  const store = createStore(remote, local, model.uploaded)
  const listed = createListed(ctx)
  const started = new Map<string, string>()
  let key = keyOf(ctx, ctx.threads.current()?.id)
  let state: 'loading' | 'ready' | 'edited' = 'loading'

  ctx.on(wireHello, store.flush)
  ctx.on(draftStarted, (draft, thread) => void started.set(draft, thread))

  const drop = (id: string) => {
    store.remove(id)
    listed.delete(id)
  }

  const publish = (saved: Saved, leaving: boolean) => {
    if (!key?.target) return
    if (isBlank(saved)) listed.delete(key.id)
    else if (leaving || listed.has(key.id)) listed.set(key.target, saved)
  }

  const keep = (leaving = false) => {
    if (!key || state === 'loading') return
    const saved = model.draft(key.id)
    publish(saved, leaving)
    store.save(key.id, { ...saved, target: key.target, updated: listed.updated(key.id) ?? Date.now() })
  }

  const loaded = async (next: Key): Promise<Saved | undefined> => {
    try {
      return await store.load(next.id)
    } catch {
      await reconnected(ctx)
      return next === key ? loaded(next) : undefined
    }
  }

  const restore = async (next: Key) => {
    const saved = await loaded(next)
    if (!saved || next !== key || state === 'edited') return
    state = 'ready'
    if (!isBlank(saved) && model.empty.get()) model.fill(saved)
  }

  const retarget = (next: Key | undefined) => {
    if (!key || !next?.target || next.target === key.target) return
    key.target = next.target
    keep()
  }

  const promotes = (next: Key | undefined) => Boolean(key?.target && next && !next.target && started.get(key.id) === next.id)

  const settle = (first: Key) => {
    key = first
    state = 'edited'
    keep()
  }

  const open = (id: string | undefined) => {
    const next = keyOf(ctx, id)
    if (next?.id === key?.id) return retarget(next)
    if (!key && next && !isBlank(model.draft())) return settle(next)
    if (key && next && promotes(next)) {
      drop(key.id)
      key = next
      return keep()
    }
    keep(true)
    key = next
    state = 'loading'
    batch(model.reset)
    switched()
    if (next) void restore(next)
  }

  const load = async () => {
    for (const saved of await store.all()) if (saved.target && !isBlank(saved)) listed.set(saved.target, saved, saved.updated)
  }

  effect(() => {
    const saved = model.draft()
    model.uploaded(saved.items)
    if (!key) return
    if (isBlank(saved) && state !== 'edited') return
    state = 'edited'
    untrack(() => publish(saved, false))
    return onTimeout(() => keep(), model.activeInput.get() ? 5000 : 300)
  })

  const drafts: Drafts = {
    list: listed.list,
    remove(id) {
      drop(id)
      if (key?.id === id) model.clear()
    },
  }

  return {
    drafts,
    open,
    keep: () => keep(),
    async start() {
      store.flush()
      void load()
      if (key) await restore(key)
    },
  }
}
