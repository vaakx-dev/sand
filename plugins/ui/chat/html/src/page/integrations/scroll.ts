import { editing, watchScrollWay } from '@sand/ui-kit/contract'
import { listen } from '@sand/reactive'
import { scrollIntent } from '../protocol'
import { post } from './post'

function relayScroll() {
  listen(window, 'touchstart', () => post(scrollIntent, { way: 'up' }), { passive: true })
  watchScrollWay(window, way => post(scrollIntent, { way }), {
    allowKey: event => !event.defaultPrevented && !editing(event.target),
  })
}

export { relayScroll }
