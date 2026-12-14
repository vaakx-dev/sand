import { pcs, wire } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Shell } from '@sand/ui-shell/contract'
import { limits, limitsChange, models, modelsChange } from '@sand/web-client/contract'
import { collectScope, derive, disposeAll, lazyValues, pulse, scoped, sig, useComputed, useSignal, type Lazy } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import type { ReactElement } from 'react'
import { Control, Surface } from './integrations/root'
import { definePlugin } from 'drydock'
import { type UsageView, usageViews } from './contract'
import { pcList } from './pcs'

interface Layout {
  main: ReactElement
  action?: ReactElement
}
type Page = () => Layout
interface Tab extends Omit<UsageView, 'body'> {
  body: Lazy<Page>
}
const kind = 'usage'
const label = 'Usage'

export default definePlugin({
  name: 'usage-page',
  description: 'Usage forecasts, plan limits and spend, alongside per-PC CPU and memory usage',
  inject: { wire, kit, pcs },
  apply(ctx) {
    const changes = pulse(ctx, [limitsChange, modelsChange], [limits, models])
    const pcViews = pcList(ctx)
    const bodies = lazyValues<Page>(ctx)

    const parts = {
      wire: ctx.wire,
      pcs: pcViews,
      limits: () => {
        changes.version.get()
        return ctx.get(limits)?.all() ?? []
      },
      sources: () => {
        changes.version.get()
        return ctx.get(models)?.sources() ?? []
      },
      refreshLimits: () => ctx.get(limits)?.refresh() ?? Promise.resolve(),
    }

    const usage: Tab = {
      id: kind,
      label,
      order: 0,
      body: async () => {
        const [{ usageModel }, { UsagePage, Refresh }] = await Promise.all([import('./model'), import('./view/page')])
        return () => {
          const model = usageModel(parts)
          return { main: <UsagePage kit={ctx.kit} model={model} />, action: <Refresh kit={ctx.kit} model={model} /> }
        }
      },
    }
    const performance: Tab = {
      id: 'performance',
      label: 'Performance',
      order: 10,
      body: async () => {
        const [{ createModel }, { PerformancePage }] = await Promise.all([import('./performance/web/model'), import('./performance/web/view/page')])
        const model = createModel(ctx)
        return () => {
          scoped(model.open())
          return { main: <PerformancePage kit={ctx.kit} model={model} /> }
        }
      },
    }
    const views = sig<Tab[]>([usage, performance])
    ctx.provide(usageViews, {
      add(view) {
        if (typeof view.body !== 'function') {
          ctx.report(new Error(`The usage view ${view.id} has no body, so it isn't shown`))
          return () => {}
        }
        const tab: Tab = {
          ...view,
          body: async () => {
            const build = await view.body()
            return () => ({ main: <Control build={build} /> })
          },
        }
        views.set([...views.get(), tab].toSorted((first, second) => first.order - second.order))
        return () => {
          views.set(views.get().filter(shown => shown !== tab))
          bodies.forget(tab.body)
        }
      },
    })

    const viewOf = (id = kind) => views.get().find(shown => shown.id === id) ?? usage
    const prefetchAll = () => views.get().forEach(view => bodies.prefetch(view.body))

    function Header({ frame, chosen, action }: { action?: ReactElement; frame: Shell; chosen: () => string }) {
      const all = useSignal(views)
      const column = useComputed(() => frame.state() === 'phone' ? '' : ctx.kit.bodyColumn)
      return (
        <div className={column + ' flex min-w-0 flex-1 items-center justify-between gap-2'}>
          <span className="contents" onPointerEnter={prefetchAll} onFocus={prefetchAll}>
            <Control
              build={() =>
                ctx.kit.segmented(
                  all.map(view => ({ value: view.id, label: view.label })),
                  chosen,
                  id => frame.open({ kind, ...(id !== kind && { id }) }, { replace: true }),
                  { label: 'Usage views' },
                )
              }
            />
          </span>
          {action}
        </div>
      )
    }
    ctx.watch(shell, frame =>
      frame
        ? joinDisposers(
            frame.nav({ id: 'usage', label, icon: 'chart', order: 150, place: 'foot', to: { kind } }),
            frame.route({
              kind,
              render: route => {
                const chosen = () => route().id ?? kind
                const view = () => viewOf(route().id)
                const loaded = derive(() => bodies.value(view().body))
                const layout = sig<Layout | undefined>(undefined)
                let stop = () => {}
                const show = () => {
                  const build = loaded.get()
                  if (!build) return
                  stop()
                  const { value, scope } = collectScope(build)
                  stop = () => disposeAll(scope)
                  layout.set(value)
                }
                scoped(loaded.subscribe(show))
                scoped(() => stop())
                show()
                const Head = () => {
                  return (
                    <Surface>
                      <Header frame={frame} chosen={chosen} action={useSignal(layout)?.action} />
                    </Surface>
                  )
                }
                function Main() {
                  return <Surface>{useSignal(layout)?.main}</Surface>
                }
                return { head: () => <Head />, ready: () => bodies.settled(view().body), main: () => <Main /> }
              },
              prefetch: route => bodies.prefetch(viewOf(route.id).body),
            }),
          )
        : undefined,
    )
  },
})
