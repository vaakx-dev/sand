import { lazyValues, useComputed } from '@sand/reactive'
import { shell, type Route, type Screen, type Shell } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { Surface } from './integrations/root'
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
      const parts = { kit: ctx.kit, model, shell: found, report }
      function Slot({ place }: { place: 'head' | 'main' }) {
        const build = useComputed(() => screens.value(loadScreen))
        return build ? build(parts, route, place) : null
      }
      return {
        ready: () => screens.settled(loadScreen),
        head: () => (
          <Surface>
            <Slot place="head" />
          </Surface>
        ),
        main: () => (
          <Surface>
            <Slot place="main" />
          </Surface>
        ),
      }
    }

    ctx.watch(shell, found =>
      found
        ? joinDisposers(
            found.nav({ id: 'calendar', label: 'Calendar', icon: 'calendar', order: 20, place: 'nav', to: { kind: calendarKind } }),
            found.route({
              kind: calendarKind,
              order: landingOrder,
              lands: true,
              render: route => screen(found, route),
              prefetch: () => screens.prefetch(loadScreen),
            }),
          )
        : undefined,
    )
  },
})
