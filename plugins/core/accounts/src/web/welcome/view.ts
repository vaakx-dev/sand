import type { Kit } from '@sand/ui-kit/contract'
import { dynamicChild } from '@vaakx-dev/vrui'
import type { LoginControl } from '../state'
import { welcomeFlow } from './flow'
import { addView, startView } from './start'

export const welcomeView = (kit: Kit, control: LoginControl, skipped: () => void) => {
  const flow = welcomeFlow(control, skipped)
  return dynamicChild(flow.step, step => (step === 'add' ? addView(kit, flow) : startView(kit, flow, control)))
}
