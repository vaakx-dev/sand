import { collectScope, disposeAll } from '@sand/reactive'
import type { SheetSpec } from '@sand/ui-shell/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { LoginControl } from '../state'
import { addFlow } from './add-flow'
import type { Step } from './steps'

export const addSheet = (kit: Kit, control: LoginControl, done: () => void, first?: Step): SheetSpec => {
  const { value: add, scope } = collectScope(() => addFlow(control, done))

  if (first) add.go(first)

  return {
    label: 'Add an account',
    look: 'bare',
    title: add.title,
    back: () => (add.step.get().kind === 'choose' ? undefined : add.back),
    body: () => add.view(kit, 'raised'),
    onClose: () => {
      disposeAll(scope)
      add.cancel()
    },
  }
}
