import type { Swipe, Way } from '@sand/ui-shell/contract'
import { editing, onSelection, watchSwipes } from '@sand/ui-kit/contract'
import { swipeEnd, swipeMove, swipeStart } from '../protocol'
import { post } from './post'

const host: Swipe = {
  move: delta => post(swipeMove, { delta }),
  end: velocity => post(swipeEnd, { velocity }),
}

const PANS: Record<Way, RegExp> = { left: /auto|manipulation|pan-x/, right: /auto|manipulation|pan-x/, up: /auto|manipulation|pan-y/, down: /auto|manipulation|pan-y/ }

const pans = (target: EventTarget | null, way: Way) => {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (!PANS[way].test(getComputedStyle(node).touchAction)) return false
  }
  return true
}

const onMedia = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('video, audio'))

export const relaySwipes = () =>
  watchSwipes(window, (way, event, { target, clientX, clientY }) => {
    if (event.defaultPrevented || editing(target) || onMedia(target) || onSelection(clientX, clientY) || !pans(target, way)) return
    post(swipeStart, { way })
    return host
  })
