import { returnFocus } from '../layers/stack'
import type { MenuRequest } from '../contract'
import { disposeAll, div, dynamicChild, onWindow, resizeObserver, sig } from '@vaakx-dev/vrui'
import { layer } from '../layer'
import { popover } from '../menus/menu'
import { firstStep, menuItems, stepView, type MenuControl, type MenuStep } from './items'
import { arrowKeys, focusFirst } from './keyboard'

const margin = 8

const fitOnScreen = (menu: Element, { x, y, above = y }: MenuRequest) => {
  const { width, height } = menu.getBoundingClientRect()
  return {
    x: Math.max(margin, Math.min(x, innerWidth - width - margin)),
    y: y + height > innerHeight - margin ? Math.max(margin, above - height) : y,
  }
}

export const menuPopup = (request: MenuRequest, close: () => void) => {
  const { actions } = request
  const current = sig<MenuStep | undefined>(firstStep(actions, request.step))
  const at = sig({ x: request.x, y: request.y })
  const control: MenuControl = { close, step: next => current.set(next), armed: () => true }
  const back = request.step
    ? close
    : () => {
        current.set(undefined)
        focusFirst(menu)
      }
  const menu = popover(
    close,
    { class: 'top-0 left-0', onKeyDown: arrowKeys },
    dynamicChild(current, step =>
      step ? div({ class: step.kind === 'confirm' ? '' : 'w-64' }, stepView(step, control, back, 'sm')) : div({ class: 'flex flex-col' }, ...menuItems(actions, control, 'sm')),
    ),
  )
  return div(
    {
      class: [layer.dialog, 'fixed'],
      'data-menu-layer': '',
      style: { left: () => `${at.get().x}px`, top: () => `${at.get().y}px` },
      onMount: node => {
        resizeObserver(menu, () => at.set(fitOnScreen(menu, request)))
        focusFirst(node)
        const stops = [onWindow(node, 'resize', close), returnFocus(node, request.from)]
        return () => disposeAll(stops)
      },
    },
    menu,
  )
}
