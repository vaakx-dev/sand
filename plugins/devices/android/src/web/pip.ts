import type { Panel } from '@sand/panel/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { div, show, span } from '@vaakx-dev/vrui'
import type { AndroidKey } from '../contract'
import { deviceCanvas } from './canvas'
import { actionButton } from './controls'
import type { StreamController } from './stream'
import type { AndroidStore } from './store'

interface PipParts {
  kit: Kit
  panel: Panel
  store: AndroidStore
  stream: StreamController
}

const PIP_KEYS: readonly { key: AndroidKey; label: string }[] = [
  { key: 'back', label: 'Back' },
  { key: 'home', label: 'Home' },
  { key: 'recents', label: 'Recents' },
]

const pipPlayer = ({ kit, panel, store, stream }: PipParts) => {
  const screen = deviceCanvas({ kit, store, stream, compact: true })

  const view = show(
    () => store.pipOpen.get() && Boolean(store.selectedSerial.get()),
    () =>
      div(
        {
          'aria-label': 'Android floating mini-player',
          class: 'ui-panel pointer-events-auto fixed right-4 bottom-20 z-30 flex w-48 flex-col overflow-hidden rounded-lg border border-neutral-700 bg-neutral-900 shadow-lg',
        },
        div(
          { class: 'flex h-8 shrink-0 items-center justify-between gap-1 border-b border-neutral-800 px-2' },
          span({ class: 'min-w-0 flex-1 truncate text-xs font-medium text-neutral-200' }, () => store.selectedSerial.get() ?? 'Android'),
          kit.iconButton({
            title: 'Open Android tab',
            'aria-label': 'Open Android tab',
            onClick: () => {
              store.pipOpen.set(false)
              panel.show('android')
            },
          }, kit.icon('external', 'xs')),
          kit.closeButton({
            size: 'sm',
            title: 'Close mini-player',
            onClick: () => store.pipOpen.set(false),
          }),
        ),
        div({ class: 'flex h-64 flex-col p-1.5' }, screen.view),
        div(
          { class: 'flex shrink-0 items-center justify-center gap-1 border-t border-neutral-800 px-1.5 py-1' },
          ...PIP_KEYS.map(({ key, label }) =>
            actionButton({
              label,
              grow: true,
              onClick: () => void stream.sendControl({ type: 'key', key }),
            }),
          ),
        ),
      ),
  )

  return { view, drawFrame: screen.drawFrame, setImageUrl: screen.setImageUrl }
}

export { pipPlayer }
