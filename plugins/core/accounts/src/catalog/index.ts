import type { ModelInfo, ModelPrice } from '../contract'
import type { Accounts } from '../auth/accounts'
import { newModelsOf } from '../auth/kinds'
import type { PlanRegistry } from '../auth/plans'
import { rawMessage } from '../errors'
import { decorate, modelOf, shownByDefault, split } from './build'
import { discover } from './discovery'
import { cacheFile, emptyPrefs, prefsFile } from './files'
import { forgotten, noticed } from './prefs'
import type { PriceList } from './prices'
import { localMetas } from './sources'
import type { Entry, ModelCache, Prefs, SourceMeta } from './types'

interface CatalogOptions {
  home: string
  accounts: Accounts
  plans: PlanRegistry
  prices: PriceList
  changed(): void
  report(error: unknown): void
}

export type Catalog = ReturnType<typeof createCatalog>

export const createCatalog = ({ home, accounts, plans, prices, changed, report }: CatalogOptions) => {
  const prefsStore = prefsFile(home, report)
  const cacheStore = cacheFile(home)
  let prefs = emptyPrefs()
  let cache: ModelCache = {}
  const running = new Map<string, Promise<void>>()
  const prints = new Map<string, string>()

  const ready = Promise.all([prefsStore.read(), cacheStore.read()]).then(([readPrefs, readCache]) => {
    prefs = readPrefs
    cache = readCache
  })

  const mode = (meta: SourceMeta) => prefs.newModels[meta.id] ?? newModelsOf(meta.kind)

  const bases = (meta: SourceMeta) => (cache[meta.id]?.models ?? []).map(found => modelOf(meta, found))

  const entry = (meta: SourceMeta, models: ModelInfo[]): Entry => {
    const checked = meta.via ? undefined : cache[meta.id]
    return {
      meta,
      models: decorate(meta, models, prefs),
      newModels: mode(meta),
      ...(checked && { checked: checked.checked }),
      ...(checked?.error && { error: checked.error }),
    }
  }

  const setPrefs = (next: Prefs) => {
    if (next === prefs) return
    prefs = next
    void prefsStore.write(prefs)
    changed()
  }

  const store = (source: string, value: ModelCache[string]) => {
    cache = { ...cache, [source]: value }
    void cacheStore.write(cache)
  }

  const clear = (id: string) => {
    prints.delete(id)
    running.delete(id)
    const { [id]: _, ...kept } = cache
    cache = kept
    void cacheStore.write(cache)
  }

  const run = async (meta: SourceMeta, current: () => boolean) => {
    const { id } = meta
    const previous = cache[id]
    const before = previous?.models ?? []
    try {
      const models = await discover(accounts, plans, meta)
      if (!current()) return
      if (!models.length) throw new Error('empty model list')
      const names = new Set(models.map(model => model.name))
      const prior = new Set(previous?.omitted)
      const missing = before.filter(model => !names.has(model.name) && !prior.has(model.name))
      const omitted = missing.map(model => model.name)
      if (missing.length) {
        const sample = omitted.slice(0, 10).join(', ')
        report(new Error(`Model discovery for ${id}: ${before.length} to ${models.length} models, omitted ${missing.length}: ${sample}`))
      }
      store(id, { checked: Date.now(), models: [...models, ...missing], ...(omitted.length && { omitted }) })
      prefs = noticed(prefs, id, [...names], mode(meta), shownByDefault(meta))
      void prefsStore.write(prefs)
    } catch (error) {
      if (!current()) return
      const message = rawMessage(error)
      if (previous?.error !== message) report(new Error(`Model discovery for ${id} failed: ${message}. Keeping ${before.length} cached models.`))
      store(id, { ...previous, checked: Date.now(), error: message })
    }
    changed()
  }

  const refreshOne = (meta: SourceMeta) => {
    const busy = running.get(meta.id)
    if (busy) return busy
    const current = () => running.get(meta.id) === started
    const started: Promise<void> = run(meta, current).finally(() => {
      if (current()) running.delete(meta.id)
    })
    running.set(meta.id, started)
    return started
  }

  const refresh = async (source?: string) => {
    await Promise.all([ready, accounts.ready])
    await Promise.all(localMetas(accounts).filter(meta => !source || meta.id === source || meta.kind === source).map(refreshOne))
  }

  const forget = (id: string) => {
    clear(id)
    setPrefs(forgotten(prefs, id))
  }

  const sync = () => {
    const metas = localMetas(accounts)
    const ids = new Set(metas.map(meta => meta.id))
    for (const id of prints.keys()) if (!ids.has(id)) clear(id)
    for (const meta of metas) {
      const print = accounts.fingerprint(meta.id)
      if (prints.get(meta.id) === print) continue
      running.delete(meta.id)
      prints.set(meta.id, print)
      void refreshOne(meta)
    }
  }

  return {
    ready,
    entries: () => localMetas(accounts).map(meta => entry(meta, bases(meta))),
    entry,
    prefs: () => prefs,
    setPrefs,
    refresh,
    sync,
    forget,
    idle: () => Promise.all([prefsStore.idle(), cacheStore.idle()]),
    price(id: string): ModelPrice | undefined {
      const parts = split(id)
      if (!parts) return prices.get(id)
      return prices.get(id) ?? prices.get(parts.name) ?? cache[parts.source]?.models?.find(model => model.name === parts.name)?.price
    },
  }
}
