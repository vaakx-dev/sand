import { actionButton, PipFrame } from '@sand/device-screen/web'
import type { Panel } from '@sand/panel/contract'
import type { IosButton } from '../contract'
import { simulatorCanvas } from './canvas'
import type { IosStore } from './store'
import type { StreamController } from './stream'

interface PipParts {
  panel: Panel
  store: IosStore
  stream: StreamController
}

const PIP_BUTTONS: readonly { button: IosButton; label: string }[] = [
  { button: 'home', label: 'Home' },
  { button: 'lock', label: 'Lock' },
  { button: 'shake', label: 'Shake' },
]

function pipPlayer({ panel, store, stream }: PipParts) {
  const screen = simulatorCanvas({ store, stream, compact: true })
  const props = {
    ariaLabel: 'iOS floating mini-player',
    openLabel: 'Open iOS tab',
    visible: () => store.pipOpen.get() && Boolean(store.selectedUdid.get()),
    title: () => store.selectedSimulator()?.name ?? 'iOS Simulator',
    onOpenTab: () => {
      store.pipOpen.set(false)
      panel.show('ios')
    },
    onClose: () => store.pipOpen.set(false),
    screen: screen.view,
    actions: PIP_BUTTONS.map(({ button: hwButton, label }) =>
      actionButton({
        label,
        grow: true,
        onClick: () => void stream.sendControl({ type: 'button', button: hwButton }),
      }),
    ),
  }
  return { view: <PipFrame {...props} />, setImageUrl: screen.setImageUrl }
}

export { pipPlayer }
