import { pcs, wire } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Shell } from '@sand/ui-shell/contract'
import { limits, limitsChange, models, modelsChange } from '@sand/web-client/contract'
import { lazyValues, onIdle, pulse, scoped, sig, useComputed, useSignal } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import type { ReactElement } from 'react'
import { loadRoot, mount, outlet } from './integrations/mount'
import { definePlugin } from 'drydock'
import { type UsageBody, type UsageView, usageViews } from './contract'
import { pcList } from './pcs'

type Controls = typeof import('./integrations/root')
const kind = 'usage'
const label = 'Usage'

export default definePlugin({
  name: 'usage-page',
  description: 'Usage forecasts, plan limits and spend, alongside per-PC CPU and memory usage',
  inject: { wire, kit, pcs },
  apply(ctx) {
    const changes = pulse(ctx, [limitsChange, modelsChange], [limits, models])
    const pcViews = pcList(ctx)
    const bodies = lazyValues<UsageBody>(ctx)
    ctx.effect(() => onIdle(() => void loadRoot().catch(ctx.report)))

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

    const headerAction = sig<ReactElement | undefined>(undefined)
    const setHeaderAction = (action: ReactElement) => {
      headerAction.set(action)
      return () => {
        if (headerAction.get() === action) headerAction.set(undefined)
      }
    }

    const usage: UsageView = {
      id: kind,
      label,
      order: 0,
      body: async () => {
        const { usageModel } = await import('./model')
        return () =>
          mount(() => {
            const model = usageModel(parts)
            return import('./view/page').then(({ UsagePage }) => <UsagePage kit={ctx.kit} model={model} register={setHeaderAction} />)
          }, ctx.report)
      },
    }
    const performance: UsageView = {
      id: 'performance',
      label: 'Performance',
      order: 10,
      body: async () => {
        const { createModel } = await import('./performance/web/model')
        const model = createModel(ctx)
        return () =>
          mount(() => {
            scoped(model.open())
            return import('./performance/web/view/page').then(({ PerformancePage }) => <PerformancePage kit={ctx.kit} model={model} />)
          }, ctx.report)
      },
    }
    const views = sig<UsageView[]>([usage, performance])
    ctx.provide(usageViews, {
      add(view) {
        if (typeof view.body !== 'function') {
          ctx.report(new Error(`The usage view ${view.id} has no body, so it isn't shown`))
          return () => {}
        }
        views.set([...views.get(), view].toSorted((first, second) => first.order - second.order))
        return () => {
          views.set(views.get().filter(shown => shown !== view))
          bodies.forget(view.body)
        }
      },
    })

    const viewOf = (id = kind) => views.get().find(shown => shown.id === id) ?? usage
    const prefetchAll = () => views.get().forEach(view => bodies.prefetch(view.body))

    function Header({ frame, chosen, Control }: { Control: Controls['Control']; frame: Shell; chosen: () => string }) {
      const all = useSignal(views)
      const active = useComputed(chosen)
      const action = useSignal(headerAction)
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
          {active === kind && action}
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
                return {
                  head: () => mount(() => loadRoot().then(({ Control }) => <Header frame={frame} chosen={chosen} Control={Control} />), ctx.report),
                  column: true,
                  ready: () => bodies.settled(view().body),
                  main: () => outlet(() => bodies.value(view().body)),
                }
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
