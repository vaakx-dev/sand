import { editing, hasOpenLayer, onSelection, watchSwipes } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Swipe, Way } from '../contract'

export const swipeGesture = (kit: Kit, begin: (way: Way) => Swipe | undefined) =>
  watchSwipes(document, begin, ({ target, clientX, clientY }) =>
    !kit.hasOpenLayer(true) && !hasOpenLayer(true) && !editing(target) && !onSelection(clientX, clientY),
  )
