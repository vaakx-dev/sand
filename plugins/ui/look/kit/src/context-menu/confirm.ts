import type { MenuAction } from '@sand/ui-shell/contract'
import { mount, stopThen, type ClassValue } from '@vaakx-dev/vrui'
import { controlButton, type ButtonProps } from '../buttons/button'
import { placeLook } from '../surface'
import { belowOf, menuLayer } from './menu'

export interface ConfirmButtonProps {
  action: MenuAction
  disabled?: () => boolean
  size?: ButtonProps['size']
  class?: ClassValue
}

const dangerTone = 'border border-danger-500/30 bg-danger-500/10 font-medium text-danger-400 hover:bg-danger-500/20'

export const confirm = (event: MouseEvent) => {
  const at = belowOf(event)
  return (action: MenuAction) => {
    if (!at) return
    const close = mount(document.body, menuLayer({ ...at, title: action.label, actions: [action], step: action.id }, () => close()))
  }
}

export const confirmButton = ({ action, disabled, size = 'sm', class: extra }: ConfirmButtonProps) =>
  controlButton(
    action.danger ? dangerTone : placeLook(false, 'group'),
    { size, class: extra, disabled, 'aria-haspopup': 'dialog', onClick: stopThen((event: MouseEvent) => confirm(event)(action)) },
    action.label,
  )
