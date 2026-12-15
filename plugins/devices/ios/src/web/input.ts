import { keyMapper } from '@sand/device-screen/input'
import type { IosKey } from '../contract'

export const keyToControlAction = keyMapper<IosKey>({
  Enter: 'enter',
  Backspace: 'delete',
  Tab: 'tab',
  Escape: 'escape',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
})
