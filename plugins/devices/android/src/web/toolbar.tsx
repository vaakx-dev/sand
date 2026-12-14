import { actionButton, DeviceToolbar, type MenuSpec } from '@sand/device-screen/web'
import type { MenuAction } from '@sand/ui-shell/contract'
import type { AndroidKey, BuildPhase } from '../contract'
import type { AndroidStore } from './store'
import type { StreamController } from './stream'

interface ToolbarParts {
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

const topToolbar = ({ store, stream, cwd }: ToolbarParts) => {
  const phase = (): BuildPhase => store.buildStatus.get()?.phase ?? 'idle'
  return (
    <DeviceToolbar
      title="Switch or manage Android devices"
      active={() => Boolean(store.selectedSerial.get())}
      label={() => deviceLabel(store)}
      menu={() => deviceMenu(store, stream)}
      buildTitle={() => store.buildStatus.get()?.summary ?? 'Build and install debug APK'}
      dotClass={() => BUILD_DOT[phase()]}
      buildLabel={() => BUILD_LABEL[phase()]}
      build={() => {
        const dir = cwd()
        if (dir) void store.runBuild(dir, 'install_run')
      }}
      screenshot={() => void store.screenshotToChat()}
      overlay={() => store.overlayEnabled.get()}
      toggleOverlay={() => void store.toggleOverlay()}
      pip={() => store.pipOpen.get()}
      togglePip={() => store.pipOpen.update(open => !open)}
    />
  )
}

function hardwareBar(stream: StreamController, store: AndroidStore) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-1 px-2 py-1">
      {HARDWARE_KEYS.map(({ key, label, short }) =>
        actionButton({
          label: short,
          title: label,
          ariaLabel: label,
          grow: true,
          compact: true,
          disabled: () => !store.selectedSerial.get(),
          onClick: () => void stream.sendControl({ type: 'key', key }),
        }),
      )}
    </div>
  )
}

export { BUILD_LABEL, HARDWARE_KEYS, hardwareBar, topToolbar }
