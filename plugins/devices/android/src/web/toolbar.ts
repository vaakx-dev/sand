import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { button, div, span } from '@vaakx-dev/vrui'
import type { AndroidKey, BuildPhase } from '../contract'
import { actionButton, barRow } from './controls'
import type { StreamController } from './stream'
import type { AndroidStore } from './store'

interface ToolbarParts {
  kit: Kit
  store: AndroidStore
  stream: StreamController
  cwd: () => string | undefined
}

const HARDWARE_KEYS: readonly { key: AndroidKey; label: string; short: string }[] = [
  { key: 'back', label: 'Back', short: 'Back' },
  { key: 'home', label: 'Home', short: 'Home' },
  { key: 'recents', label: 'Recents', short: 'Recents' },
  { key: 'rotate', label: 'Rotate screen', short: 'Rotate' },
  { key: 'power', label: 'Power', short: 'Power' },
  { key: 'volume_up', label: 'Volume up', short: 'Vol+' },
  { key: 'volume_down', label: 'Volume down', short: 'Vol-' },
]

const BUILD_DOT: Record<BuildPhase, string> = {
  idle: 'bg-neutral-600',
  building: 'bg-warning-400',
  testing: 'bg-warning-400',
  installing: 'bg-warning-400',
  succeeded: 'bg-success-400',
  failed: 'bg-danger-400',
}

const BUILD_LABEL: Record<BuildPhase, string> = {
  idle: 'Build',
  building: 'Building',
  testing: 'Testing',
  installing: 'Installing',
  succeeded: 'Built',
  failed: 'Failed',
}

const deviceLabel = (store: AndroidStore) => {
  const busy = store.busy.get()
  if (busy) return busy
  const serial = store.selectedSerial.get()
  if (!serial) return 'No device'
  const match = store.devices.get().find(item => item.serial === serial)
  if (!match) return serial
  return match.avd ?? match.model ?? match.serial
}

const deviceMenu = (store: AndroidStore, stream: StreamController): MenuSpec => {
  const serial = store.selectedSerial.get()
  const deviceActions: MenuAction[] = store.devices.get().map(device => ({
    id: `select:${device.serial}`,
    label: `${device.avd ?? device.model ?? device.serial} (${device.state})`,
    icon: 'smartphone',
    group: 'devices',
    active: device.serial === serial,
    run: () => {
      store.selectedSerial.set(device.serial)
      void stream.start(device.serial)
    },
  }))

  const avdActions: MenuAction[] = store.avds
    .get()
    .filter(avd => !avd.runningSerial)
    .map(avd => ({
      id: `boot:${avd.name}`,
      label: `Boot ${avd.name}`,
      icon: 'zap',
      group: 'avds',
      run: () => void store.bootAvd(avd.name),
    }))

  const manageActions: MenuAction[] = [
    {
      id: 'connect-wireless',
      label: 'Connect wireless ADB…',
      icon: 'wifi',
      group: 'manage',
      ask: {
        placeholder: '192.168.1.20:5555',
        tip: 'Host and port for adb connect',
        submit: 'Connect',
        preview: (text: string) => (text.trim() ? undefined : 'Enter host:port'),
        run: (address: string) => store.connectWireless(address),
      },
      run: () => {},
    },
  ]

  if (serial) {
    manageActions.push(
      {
        id: 'snapshot-save',
        label: 'Save snapshot…',
        icon: 'archive',
        group: 'snapshots',
        ask: {
          placeholder: 'clean-login',
          tip: 'Snapshot name to save on this emulator',
          submit: 'Save',
          preview: (text: string) => (text.trim() ? undefined : 'Enter a snapshot name'),
          run: (name: string) => store.saveSnapshot(serial, name),
        },
        run: () => {},
      },
      {
        id: 'snapshot-load',
        label: 'Load snapshot…',
        icon: 'reload',
        group: 'snapshots',
        ask: {
          placeholder: 'clean-login',
          tip: 'Snapshot name to restore',
          submit: 'Load',
          preview: (text: string) => (text.trim() ? undefined : 'Enter a snapshot name'),
          run: (name: string) => store.loadSnapshot(serial, name),
        },
        run: () => {},
      },
      {
        id: 'stop-device',
        label: 'Stop device',
        icon: 'stop',
        group: 'manage',
        danger: true,
        run: () => void store.stopDevice(serial),
      },
    )
  }

  manageActions.push({
    id: 'refresh-devices',
    label: 'Refresh devices',
    icon: 'reload',
    group: 'manage',
    run: () => void store.refreshDevices(),
  })

  return { title: 'Android devices', actions: [...deviceActions, ...avdActions, ...manageActions] }
}

const topToolbar = ({ kit, store, stream, cwd }: ToolbarParts) => {
  const menu = kit.contextMenu()
  const phase = (): BuildPhase => store.buildStatus.get()?.phase ?? 'idle'

  return div(
    { class: 'flex shrink-0 items-center gap-1.5 border-b border-neutral-800 px-2 py-1.5' },
    button(
      {
        type: 'button',
        class: 'ui-control inline-flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-neutral-100',
        title: 'Switch or manage Android devices',
        onClick: event => menu.openBelow(event, () => deviceMenu(store, stream)),
      },
      span({ class: () => ['h-1.5 w-1.5 shrink-0 rounded-full', store.selectedSerial.get() ? 'bg-success-400' : 'bg-neutral-600'] }),
      span({ class: 'min-w-0 flex-1 truncate text-left' }, () => deviceLabel(store)),
    ),
    button(
      {
        type: 'button',
        title: () => store.buildStatus.get()?.summary ?? 'Build and install debug APK',
        class: 'ui-control inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-neutral-200',
        onClick: () => {
          const dir = cwd()
          if (dir) void store.runBuild(dir, 'install_run')
        },
      },
      span({ class: () => ['h-1.5 w-1.5 shrink-0 rounded-full', BUILD_DOT[phase()]] }),
      span(() => BUILD_LABEL[phase()]),
    ),
    kit.iconButton({
      title: 'Screenshot to chat',
      'aria-label': 'Screenshot to chat',
      onClick: () => void store.screenshotToChat(),
    }, kit.icon('camera', 'sm')),
    kit.iconButton({
      title: 'Toggle @eN accessibility overlay',
      'aria-label': 'Toggle accessibility overlay',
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

const hardwareBar = (stream: StreamController, store: AndroidStore) =>
  barRow(
    ...HARDWARE_KEYS.map(({ key, label, short }) =>
      actionButton({
        label: short,
        title: label,
        ariaLabel: label,
        grow: true,
        compact: true,
        disabled: () => !store.selectedSerial.get(),
        onClick: () => void stream.sendControl({ type: 'key', key }),
      }),
    ),
  )

export { BUILD_LABEL, HARDWARE_KEYS, hardwareBar, topToolbar }
