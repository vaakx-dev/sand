import { pcs, wire } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Shell } from '@sand/ui-shell/contract'
import { limits, limitsChange, models, modelsChange } from '@sand/web-client/contract'
import { lazyValues, pulse, scoped, sig, useSignal, type Lazy } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import type { ReactElement } from 'react'
import { loadRoot, outlet, type Page } from './integrations/mount'
import { definePlugin } from 'drydock'
import { type UsageView, usageViews } from './contract'
import { pcList } from './pcs'

type Controls = typeof import('./integrations/root')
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
        const { usageModel } = await import('./model')
        return () => {
          const model = usageModel(parts)
          return import('./view/page').then(({ UsagePage, Refresh }) => ({
            main: <UsagePage kit={ctx.kit} model={model} />,
            action: <Refresh kit={ctx.kit} model={model} />,
          }))
        }
      },
    }
    const performance: Tab = {
      id: 'performance',
      label: 'Performance',
      order: 10,
      body: async () => {
        const { createModel } = await import('./performance/web/model')
        const model = createModel(ctx)
        return () => {
          scoped(model.open())
          return import('./performance/web/view/page').then(({ PerformancePage }) => ({ main: <PerformancePage kit={ctx.kit} model={model} /> }))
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
            const [build, { Control }] = await Promise.all([view.body(), loadRoot()])
            return async () => ({ main: <Control build={build} /> })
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

    function Header({ frame, chosen, Control, action }: { action?: ReactElement; Control: Controls['Control']; frame: Shell; chosen: () => string }) {
      const all = useSignal(views)
      return (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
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
                const { head, main } = outlet(
                  () => bodies.value(view().body),
                  (Control, action) => <Header frame={frame} chosen={chosen} Control={Control} action={action} />,
                  ctx.report,
                )
                return { head: () => head, column: true, ready: () => bodies.settled(view().body), main: () => main }
              },
              prefetch: route => {
                void loadRoot().catch(ctx.report)
                bodies.prefetch(viewOf(route.id).body)
                if (route.id && route.id !== kind && route.id !== performance.id) return
                bodies.prefetch(route.id === performance.id ? usage.body : performance.body)
                void import('./view/page').catch(ctx.report)
                void import('./performance/web/view/page').catch(ctx.report)
              },
            }),
          )
        : undefined,
    )
  },
})
