import { derive, stored, type Derive, type Sig } from '@vaakx-dev/vrui'
import type { Aside, AsideKind, ShellState } from './contract'
import type { Built } from './screens'

interface LayoutParts {
  width: Sig<number>
  phone: Derive<boolean>
  screen: () => Built | undefined
  shownAsides: Derive<Aside[]>
}

const DESK_WIDTH = 1000

const SIDE_WIDTH = 288

const PANEL_WIDTH = 352

const shellLayout = ({ width, phone, screen, shownAsides }: LayoutParts) => {
  const picked: Record<AsideKind, ReturnType<typeof stored<string | null>>> = {
    panel: stored<string | null>('sand.shell.panel', ''),
    drawer: stored<string | null>('sand.shell.drawer', ''),
  }

  const openOf = (kind: AsideKind) =>
    derive(() => {
      if (phone.get()) return undefined
      const id = picked[kind].get()
      return shownAsides.get().find(spec => spec.kind === kind && (id === null || spec.id === id))
    })
  const openPanel = openOf('panel')
  const openDrawer = openOf('drawer')

  const state = derive<ShellState>(() => {
    if (phone.get()) return 'phone'
    return width.get() < DESK_WIDTH && (openPanel.get() || screen()?.split) ? 'drawer' : 'wide'
  })

  const opened: Record<AsideKind, typeof openPanel> = { panel: openPanel, drawer: openDrawer }

  return {
    state,
    openPanel,
    openDrawer,
    shownOnDesk: (spec: Pick<Aside, 'id' | 'kind'>) => opened[spec.kind].get()?.id === spec.id,
    showOnDesk(spec: Aside, show: boolean) {
      picked[spec.kind].set(show ? spec.id : '')
    },
  }
}

export { PANEL_WIDTH, SIDE_WIDTH, shellLayout }
