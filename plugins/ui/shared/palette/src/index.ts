import { keys } from '@sand/keys/contract'
import { lazyValues, owned } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { kit } from '@sand/ui-kit/contract'
import { shell } from '@sand/ui-shell/contract'
import { deferredExtensions } from '@sand/web/contract'
import { collectScope, disposeAll, effect, sig, untrack } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { palette, visitsOf, type Palette, type PaletteLater, type PalettePage, type PaletteSource } from './contract'
import { readVisits, writeVisits } from './integrations/visits'
import { merged, rootPage } from './root'
import type { searchSheet } from './sheet/sheet'
import { Visits } from './visits'

type SearchSheet = typeof searchSheet

const loadSheet = () => import('./sheet/sheet').then(({ searchSheet }) => searchSheet)

export default definePlugin({
  name: 'palette',
  description: 'Search (mod+k) as a sheet: threads, saved folders, bots, projects, models and other actions, with pages you step through and go back from',
  inject: { kit, shell },
  apply(ctx) {
    const sources = new Set<PaletteSource>()
    const laters = new Set<PaletteLater>()
    const sourcesVersion = sig(0)
    const bumpSources = () => sourcesVersion.update(version => version + 1)
    const root = rootPage(
      () => [...sources],
      () => [...laters],
    )
    const stack = sig<PalettePage[]>([])
    const visits = new Visits({ saved: readVisits(), save: writeVisits })
    const sheets = lazyValues<SearchSheet>(ctx)
    const wanted = sig(false)
    const prefetch = () => {
      wanted.set(true)
      sheets.prefetch(loadSheet)
    }
    let query = ''

    const host: Palette = {
      open(start = '') {
        void ctx.get(deferredExtensions)?.load()
        prefetch()
        query = typeof start === 'string' ? start : ''
        stack.set([typeof start === 'string' ? root : start])
      },
      close: () => stack.set([]),
      source(source) {
        sources.add(source)
        bumpSources()
        return () => {
          sources.delete(source)
          bumpSources()
        }
      },
      later(source) {
        laters.add(source)
        bumpSources()
        return () => {
          laters.delete(source)
          bumpSources()
        }
      },
      items: (page, typed) => merged([...sources].filter(source => source.page === page), typed),
      used: key => visits.used(key),
    }

    let shown: string | undefined
    ctx.effect(() =>
      effect(() => {
        const key = visitsOf(ctx.shell.current())
        if (shown !== undefined && key !== shown) visits.record(key)
        shown = key
      }),
    )

    const parts = {
      kit: ctx.kit,
      shell: ctx.shell,
      stack,
      sourcesVersion,
      query: () => query,
      used: host.used,
      fail: (error: unknown) => void toastsOf(ctx).error('Couldn’t finish that', error),
    }
    const mount = (searchSheet: SearchSheet) => {
      const { scope } = collectScope(() => untrack(() => searchSheet(parts)))
      return () => disposeAll(scope)
    }
    owned(ctx, () =>
      effect(() => {
        if (!wanted.get()) return
        const searchSheet = sheets.value(loadSheet)
        if (searchSheet) return mount(searchSheet)
        if (sheets.settled(loadSheet)) untrack(host.close)
      }),
    )
    const toggle = () => (stack.get().length ? host.close() : host.open())
    ctx.provide(palette, host)
    ctx.watch(keys, found => found?.bind({ key: 'mod+k', global: true, passthrough: true, run: toggle }))
    ctx.effect(() => ctx.shell.nav({ id: 'search', label: 'Search', icon: 'search', order: 0, look: 'field', keys: 'mod+k', run: () => host.open(), prefetch }))
  },
})
