import { Watch, reactView } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { LoginControl } from '../state'
import { welcomeFlow } from './flow'
import { addView, startView } from './start'

export const welcomeView = (kit: Kit, control: LoginControl, skipped: () => void) => {
  const flow = welcomeFlow(control, skipped)
  return reactView(<Watch source={flow.step}>{step => (step === 'add' ? addView(kit, flow) : startView(kit, flow, control))}</Watch>)
}
