import { slot, reactView } from '@sand/web-client/web/contract'
import type { Wire } from '@sand/devices-contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { effect, sig } from '@sand/reactive'
import { type Mode, modes, type ModeState, modeWire, permissionMode, permissionModeSet } from '../contract'

export interface Place {
  conversation: string
  pc?: string
}

export const modeLabels: Record<Mode, string> = { off: 'Off', ask: 'Ask', auto: 'Auto' }

export const createModeState = (wire: Wire, place: () => Place | undefined, report: (error: unknown) => void) => {
  const state = sig<ModeState | undefined>(undefined)
  const load = () => {
    const found = place()
    if (!found) return state.set(undefined)
    wire.call(permissionMode, { id: found.conversation }, found.pc).then(
      value => {
        if (place()?.conversation === found.conversation) state.set(value)
      },
      () => state.set(undefined),
    )
  }
  const connect = () => {
    effect(load)
    effect(() => wire.on(modeWire, load, { from: 'all' }))
  }
  const choose = (mode: Mode) => {
    const found = place()
    if (!found) return
    void wire.call(permissionModeSet, { id: found.conversation, mode }, found.pc).then(value => state.set(value), report)
  }
  return { state, choose, connect }
}

export type ModeControl = ReturnType<typeof createModeState>

const shownMode = ({ mode, from }: ModeState) => (from ? `${modeLabels[mode]}, inherited` : modeLabels[mode])

export const modeRow = (kit: Kit, control: ModeControl) => {
  const menu = kit.contextMenu()
  const action = (mode: Mode): MenuAction => ({
    id: mode,
    label: modeLabels[mode],
    active: control.state.get()?.mode === mode,
    run: () => control.choose(mode),
  })
  const open = (event: MouseEvent) => menu.openBelow(event, () => ({ title: 'Permissions', actions: modes.map(action) }))
  return reactView(
    <div>
      {slot(
        kit.cardItem(
          {
            lead: kit.icon('shield', 'sm'),
            end: () => {
              const value = control.state.get()
              return value ? shownMode(value) : ''
            },
            menu: true,
            'aria-haspopup': 'menu',
            onClick: open,
          },
          'Permissions',
        ),
      )}
      {slot(menu.view())}
    </div>,
    { connect: control.connect },
  )
}
