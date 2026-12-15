import { keyMapper } from '@sand/device-screen/input'
import type { AndroidKey } from '../contract'

export const keyToControlAction = keyMapper<AndroidKey>({
  Enter: 'enter',
  Backspace: 'delete',
  Tab: 'tab',
  Escape: 'escape',
  Home: 'home',
  AudioVolumeUp: 'volume_up',
  AudioVolumeDown: 'volume_down',
})
