import { sig } from '@vaakx-dev/vrui'
import { addFlow } from '../add/add-flow'
import type { Step } from '../add/steps'
import type { LoginControl } from '../state'

type WelcomeStep = 'start' | 'add'

export const welcomeFlow = (control: LoginControl, skipped: () => void) => {
  const step = sig<WelcomeStep>('start')

  const add = addFlow(control, () => back())

  const pick = (next: Step) => {
    step.set('add')
    add.go(next)
  }

  const back = () => {
    add.back()
    step.set('start')
  }

  const skip = () => {
    back()
    skipped()
  }

  return { step, add, pick, back, skip }
}

export type WelcomeFlow = ReturnType<typeof welcomeFlow>
