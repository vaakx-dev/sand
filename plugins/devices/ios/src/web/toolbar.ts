import { actionButton, barRow, buildStatusButton, devicePickerButton, toolbarRow } from '@sand/device-screen/web'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import type { IosBuildPhase, IosButton } from '../contract'
import type { IosStore } from './store'
import type { StreamController } from './stream'

interface ToolbarParts {
  kit: Kit
  store: IosStore
  stream: StreamController
  cwd: () => string | undefined
}

const HARDWARE_BUTTONS: readonly { button: IosButton; label: string; short: string }[] = [
  { button: 'home', label: 'Home', short: 'Home' },
  { button: 'lock', label: 'Lock screen', short: 'Lock' },
  { button: 'shake', label: 'Shake gesture', short: 'Shake' },
  { button: 'rotate_left', label: 'Rotate left', short: 'Rot L' },
  { button: 'rotate_right', label: 'Rotate right', short: 'Rot R' },
  { button: 'siri', label: 'Siri', short: 'Siri' },
]

const BUILD_DOT: Record<IosBuildPhase, string> = {
  idle: 'bg-neutral-600',
  building: 'bg-warning-400',
  testing: 'bg-warning-400',
  installing: 'bg-warning-400',
  succeeded: 'bg-success-400',
  failed: 'bg-danger-400',
}

const BUILD_LABEL: Record<IosBuildPhase, string> = {
  idle: 'Build',
  building: 'Building',
  testing: 'Testing',
  installing: 'Installing',
  succeeded: 'Built',
  failed: 'Failed',
}

function simulatorLabel(store: IosStore) {
  const busy = store.busy.get()
  if (busy) return busy
  const sim = store.selectedSimulator()
  if (sim) return sim.name
  const env = store.env.get()
  if (env && !env.supported) return 'macOS required'
  return 'No simulator'
}

function simulatorMenu(store: IosStore, stream: StreamController): MenuSpec {
  const current = store.selectedUdid.get()
  const sims = store.simulators.get().filter(sim => sim.available)

  const bootedActions: MenuAction[] = sims
    .filter(sim => sim.state === 'booted')
    .map(sim => ({
      id: `select:${sim.udid}`,
      label: `${sim.name}${sim.runtimeName ? ` · ${sim.runtimeName}` : ''}`,
      icon: 'smartphone',
      group: 'booted',
      active: sim.udid === current,
      run: () => {
        store.selectedUdid.set(sim.udid)
        void stream.start(sim.udid)
      },
    }))

  const shutdownActions: MenuAction[] = sims
    .filter(sim => sim.state !== 'booted')
    .slice(0, 12)
    .map(sim => ({
      id: `boot:${sim.udid}`,
      label: `Boot ${sim.name}${sim.runtimeName ? ` (${sim.runtimeName})` : ''}`,
      icon: 'zap',
      group: 'shutdown',
      run: () => void store.bootSimulator(sim.udid),
    }))

  const manageActions: MenuAction[] = [
    {
      id: 'open-simulator-app',
      label: 'Open Simulator.app',
      icon: 'external',
      group: 'manage',
      run: () => void store.openSimulatorApp(current),
    },
    {
      id: 'create-simulator',
      label: 'Create simulator…',
      icon: 'plus',
      group: 'manage',
      ask: {
        placeholder: 'iPhone 16 Pro Dev',
        tip: 'Name for the new iOS Simulator',
        submit: 'Create',
        preview: (text: string) => (text.trim() ? undefined : 'Enter a simulator name'),
        run: (name: string) => store.createSimulator(name),
      },
      run: () => {},
    },
  ]

  if (current) {
    manageActions.push(
      {
        id: 'shutdown-simulator',
        label: 'Shut down simulator',
        icon: 'stop',
        group: 'current',
        run: () => void store.shutdownSimulator(current),
      },
      {
        id: 'erase-simulator',
        label: 'Erase simulator',
        icon: 'trash',
        group: 'current',
        danger: true,
        run: () => void store.eraseSimulator(current),
      },
    )
  }

  manageActions.push({
    id: 'refresh-simulators',
    label: 'Refresh simulators',
    icon: 'reload',
    group: 'manage',
    run: () => {
      void store.refreshDevices()
      void store.refreshEnv(undefined, true)
    },
  })

  return { title: 'iOS Simulators', actions: [...bootedActions, ...shutdownActions, ...manageActions] }
}

function topToolbar({ kit, store, stream, cwd }: ToolbarParts) {
  const menu = kit.contextMenu()
  const phase = (): IosBuildPhase => store.buildStatus.get()?.phase ?? 'idle'

  return toolbarRow(
    devicePickerButton({
      title: 'Switch or manage iOS Simulators',
      active: () => Boolean(store.selectedUdid.get()),
      label: () => simulatorLabel(store),
      onClick: event => menu.openBelow(event, () => simulatorMenu(store, stream)),
    }),
    buildStatusButton({
      title: () => store.buildStatus.get()?.summary ?? 'Build, install, and launch iOS app',
      dotClass: () => BUILD_DOT[phase()],
      label: () => BUILD_LABEL[phase()],
      onClick: () => {
        const dir = cwd()
        if (dir) void store.runBuild(dir, 'install_run')
      },
    }),
    kit.iconButton({
      title: 'Screenshot to chat',
      'aria-label': 'Screenshot to chat',
      onClick: () => void store.screenshotToChat(),
    }, kit.icon('camera', 'sm')),
    kit.iconButton({
      title: 'Toggle @eN accessibility overlay',
      'aria-label': 'Toggle @eN accessibility overlay',
      active: () => store.overlayEnabled.get(),
      onClick: () => void store.toggleOverlay(),
    }, kit.icon('eye', 'sm')),
    kit.iconButton({
      title: 'Toggle floating mini-player',
      'aria-label': 'Toggle floating mini-player',
      active: () => store.pipOpen.get(),
      onClick: () => store.pipOpen.update(open => !open),
    }, kit.icon('expand', 'sm')),
    menu.view(),
  )
}

function hardwareBar(stream: StreamController, store: IosStore) {
  return barRow(
    ...HARDWARE_BUTTONS.map(({ button: hwButton, label, short }) =>
      actionButton({
        label: short,
        title: label,
        ariaLabel: label,
        grow: true,
        compact: true,
        disabled: () => !store.selectedUdid.get(),
        onClick: () => void stream.sendControl({ type: 'button', button: hwButton }),
      }),
    ),
  )
}

export { BUILD_LABEL, HARDWARE_BUTTONS, hardwareBar, topToolbar }
