import { pcs, wire } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Shell } from '@sand/ui-shell/contract'
import { limits, limitsChange, models, modelsChange } from '@sand/web-client/contract'
import { lazyValues, pulse, sig, useComputed, useSignal } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import { lazy } from 'react'
import type { ReactElement } from 'react'
import { loadRoot, mount } from './integrations/mount'
import { definePlugin } from 'drydock'
import { type UsageBody, type UsageView, usageViews } from './contract'
import { pcList } from './pcs'

const Control = lazy(() => loadRoot().then(({ Control }) => ({ default: Control })))
const kind = 'usage'
const label = 'Usage'

export default definePlugin({
  name: 'usage-page',
  description:
    'Usage page, opened from the sidebar foot: a forecast of each limit of the plan that runs out first, what is left of each plan across its pooled accounts on every PC, and daily cost by model, beside the other views added to it, like Performance',
  inject: { wire, kit, pcs },
  apply(ctx) {
    const changes = pulse(ctx, [limitsChange, modelsChange], [limits, models])
    const pcViews = pcList(ctx)
    const bodies = lazyValues<UsageBody>(ctx)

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
      body: () =>
        import('./view/page').then(
          ({ UsagePage }) =>
            () =>
              mount(<UsagePage kit={ctx.kit} deps={parts} register={setHeaderAction} />),
        ),
    }
    const performance: UsageView = {
      id: 'performance',
      label: 'Performance',
      order: 10,
      body: async () => {
        const [{ PerformancePage }, { createModel }] = await Promise.all([import('./performance/web/view/page'), import('./performance/web/model')])
        const model = createModel(ctx)
        return () => mount(<PerformancePage kit={ctx.kit} model={model} />)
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

    function Header({ frame, chosen }: { frame: Shell; chosen: () => string }) {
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
    function Body({ view }: { view: () => UsageView }) {
      const build = useComputed(() => bodies.value(view().body))
      return <div className="flex min-h-0 min-w-0 flex-1 flex-col">{build && <Control build={build} />}</div>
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
                  head: () => mount(<Header frame={frame} chosen={chosen} />),
                  column: true,
                  ready: () => bodies.settled(view().body),
                  main: () => mount(<Body view={view} />),
                }
              },
              prefetch: route => {
                void loadRoot()
                bodies.prefetch(viewOf(route.id).body)
              },
            }),
          )
        : undefined,
    )
  },
})
