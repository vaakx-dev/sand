import { derive, effect, onTimeout, sig, untrack, type Derive, type Sig } from '@vaakx-dev/vrui'
import type { Place } from './address'
import type { Route } from './contract'

interface StageParts {
  place: Sig<Place>
  requested: Derive<Route>
  ready(route: Route): boolean
  prefetch(route: Route): void
}

const HOLD_MS = 300

const stagedRoute = ({ place, requested, ready, prefetch }: StageParts) => {
  let asked = untrack(() => place.get())
  let shownPlace = asked
  let stopHold = () => {}
  const overdue = sig<Place | undefined>(undefined)
  const staged = sig(untrack(() => requested.get()))

  const ask = (at: Place, route: Route) => {
    asked = at
    stopHold()
    stopHold = onTimeout(() => overdue.set(at), HOLD_MS)
    untrack(() => prefetch(route))
  }

  effect(() => {
    const at = place.get()
    const route = requested.get()
    if (at !== asked) ask(at, route)
    if (at !== shownPlace && overdue.get() !== at && !ready(route)) return
    shownPlace = at
    untrack(() => staged.set(route))
  })

  return derive(() => staged.get())
}

export { HOLD_MS, stagedRoute }
