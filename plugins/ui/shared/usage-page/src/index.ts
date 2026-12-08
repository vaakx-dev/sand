import { pcs, wire } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Shell } from '@sand/ui-shell/contract'
import { limits, limitsChange, models, modelsChange } from '@sand/web-client/contract'
import { lazyValues, onIntent, pulse } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import { derive, div, dynamicChild, sig, span } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { type UsageBody, type UsageView, usageViews } from './contract'
import { pcList } from './pcs'

const kind = 'usage'
const label = 'Usage'

export default definePlugin({
  name: 'usage-page',
  description: 'Usage page, opened from the sidebar foot: a forecast of each limit of the plan that runs out first, what is left of each plan across its pooled accounts on every PC, and daily cost by model, beside the other views added to it, like Performance',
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
      refreshLimits: () => ctx.get(limits)?.refresh().catch(() => {}) ?? Promise.resolve(),
    }

    const headerAction = sig<(() => HTMLElement) | undefined>(undefined)
    const setHeaderAction = (action: () => HTMLElement) => {
      headerAction.set(action)
      return () => {
        if (headerAction.get() === action) headerAction.set(undefined)
      }
    }

    const usage: UsageView = {
      id: kind,
      label,
      order: 0,
      body: () => import('./view/page').then(({ usagePage }) => () => ctx.kit.pageBody({}, usagePage(ctx.kit, parts, setHeaderAction))),
    }
    const views = sig<UsageView[]>([usage])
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

    const switcher = (frame: Shell, chosen: () => string) =>
      dynamicChild(views, all =>
        all.length < 2
          ? span(label)
          : span(
              { class: 'contents', ...onIntent(prefetchAll) },
              ctx.kit.segmented(
                all.map(view => ({ value: view.id, label: view.label })),
                chosen,
                id => frame.open({ kind, ...(id !== kind && { id }) }, { replace: true }),
                { label: 'Usage views' },
              ),
            ),
      )

    ctx.watch(shell, frame =>
      frame
        ? joinDisposers(
            frame.nav({ id: 'usage', label, icon: 'chart', order: 150, place: 'foot', to: { kind } }),
            frame.route({
              kind,
              render: route => {
                const chosen = () => route().id ?? kind
                const view = derive(() => viewOf(route().id))
                return {
                  head: () =>
                    div(
                      { class: 'flex min-w-0 flex-1 items-center justify-between gap-2' },
                      switcher(frame, chosen),
                      dynamicChild(() => (chosen() === kind ? headerAction.get() : undefined), action => action?.() ?? null),
                    ),
                  column: true,
                  ready: () => bodies.settled(view.get().body),
                  main: () => div({ class: 'flex min-h-0 min-w-0 flex-1 flex-col' }, dynamicChild(() => bodies.value(view.get().body), body => body?.() ?? null)),
                }
              },
              prefetch: route => bodies.prefetch(viewOf(route.id).body),
            }),
          )
        : undefined,
    )
  },
})
