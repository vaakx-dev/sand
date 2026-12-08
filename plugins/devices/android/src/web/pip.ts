import { actionButton, pipFrame } from '@sand/device-screen/web'
import type { Panel } from '@sand/panel/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { AndroidKey } from '../contract'
import { deviceCanvas } from './canvas'
import type { AndroidStore } from './store'
import type { StreamController } from './stream'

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
  const view = pipFrame({
    kit,
    ariaLabel: 'Android floating mini-player',
    openLabel: 'Open Android tab',
    visible: () => store.pipOpen.get() && Boolean(store.selectedSerial.get()),
    title: () => store.selectedSerial.get() ?? 'Android',
    onOpenTab: () => {
      store.pipOpen.set(false)
      panel.show('android')
    },
    onClose: () => store.pipOpen.set(false),
    screen: screen.view,
    actions: PIP_KEYS.map(({ key, label }) =>
      actionButton({
        label,
        grow: true,
        onClick: () => void stream.sendControl({ type: 'key', key }),
      }),
    ),
  })

  return { view, drawFrame: screen.drawFrame, setImageUrl: screen.setImageUrl }
}

export { pipPlayer }
