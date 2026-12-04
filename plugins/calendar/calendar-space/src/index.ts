import { lazyValues } from '@sand/reactive'
import { shell, type Route, type Screen, type Shell } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { div, dynamicChild, effect, sig, untrack } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { inject } from './context'
import { calendarModel } from './model'
import type { calendarScreen } from './screen'
import { calendarKind } from './section'

type CalendarScreen = typeof calendarScreen

const landingOrder = 500

const loadScreen = () => import('./screen').then(({ calendarScreen }) => calendarScreen)

export default definePlugin({
  name: 'calendar-space',
  description: 'Calendar in the sidebar and its screen: your events as an agenda or a week, quick add, and the details of each event',
  inject,
  apply(ctx) {
    const model = calendarModel(ctx)
    const screens = lazyValues<CalendarScreen>(ctx)
    const report = (error: unknown) => ctx.report(error)

    const screen = (found: Shell, route: () => Route): Screen => {
      const built = sig<ReturnType<CalendarScreen> | undefined>(undefined)
      effect(() => {
        const make = screens.value(loadScreen)
        if (make) untrack(() => built.set(make({ kit: ctx.kit, model, shell: found, report }, route)))
      })
      return {
        ready: () => screens.settled(loadScreen),
        head: () => dynamicChild(built, shown => (shown ? div({ class: 'contents' }, ...shown.head()) : null)),
        main: () => div({ class: 'flex h-full min-h-0 flex-1 flex-col' }, dynamicChild(built, shown => shown?.main() ?? null)),
      }
    }

    ctx.watch(shell, found =>
      found
        ? joinDisposers(
            found.nav({ id: 'calendar', label: 'Calendar', icon: 'calendar', order: 20, place: 'nav', to: { kind: calendarKind } }),
            found.route({ kind: calendarKind, order: landingOrder, lands: true, render: route => screen(found, route), prefetch: () => screens.prefetch(loadScreen) }),
          )
        : undefined,
    )
  },
})
