import { show } from '@vaakx-dev/vrui'
import { plainButton } from '../buttons/button'
import { icon } from '../icons/lucide'
import { placeLook } from '../surface'

export interface Reset {
  changed(): boolean
  run(): void
}

const label = 'Reset to default'

export const resetButton = ({ changed, run }: Reset) =>
  show(changed, () =>
    plainButton(
      {
        title: label,
        'aria-label': label,
        class: ['ui-pill ui-touch-target inline-flex h-5 w-5 shrink-0 items-center justify-center transition-colors duration-150 text-neutral-500 hover:text-neutral-100', placeLook(false, undefined)],
        onClick: run,
      },
      icon('retry', 'xs'),
    ),
  )
