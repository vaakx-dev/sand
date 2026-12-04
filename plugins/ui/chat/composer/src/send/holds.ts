import { registry } from '@sand/reactive'
import { derive } from '@vaakx-dev/vrui'
import type { SendHold } from '../contract'

export const createHolds = () => {
  const holds = registry<SendHold>()
  const reason = derive(() => holds.items.get().map(hold => hold()).find(Boolean))
  return { reason, add: holds.add }
}
