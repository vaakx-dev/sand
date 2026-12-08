import {
  actionButton,
  barRow,
  crashCard,
  drawerTabButton,
  infoCard,
  logDrawerBody,
  logLevelSelect,
  logRow,
  logScrollBox,
  textField,
  toggleButton,
  toolsBody,
  toolsCard,
} from '@sand/device-screen/web'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, list, show, sig, span } from '@vaakx-dev/vrui'
import type { LogLevel } from '../contract'
import { filterLogs, type AndroidStore, type DrawerTab } from './store'

const LOG_LEVELS: readonly LogLevel[] = ['V', 'D', 'I', 'W', 'E', 'F']
const FONT_SCALES = [0.85, 1, 1.15, 1.3] as const

const LEVEL_COLOR: Record<LogLevel, string> = {
  V: 'text-neutral-500',
  D: 'text-neutral-400',
  I: 'text-neutral-200',
  W: 'text-warning-400',
  E: 'text-danger-400',
  F: 'text-danger-400 font-semibold',
}

const logcatView = (kit: Kit, store: AndroidStore) => {
  const filtered = derive(() => filterLogs(store.logs.get(), store.logLevel.get(), store.logQuery.get()))
  return logDrawerBody(
    div(
      { class: 'flex shrink-0 items-center gap-1.5' },
      logLevelSelect({
        levels: LOG_LEVELS,
        current: () => store.logLevel.get(),
        onChange: next => {
          store.logLevel.set(next)
          const serial = store.selectedSerial.get()
          if (serial) void store.setLogSubscription(serial, true)
        },
      }),
      textField({
        placeholder: 'Filter tag, package, or text',
        ariaLabel: 'Filter logcat',
        onInput: value => store.logQuery.set(value),
      }),
      kit.iconButton({ title: 'Clear logs', 'aria-label': 'Clear logs', onClick: () => void store.clearLogs() }, kit.icon('trash', 'sm')),
    ),
    show(
      () => store.crashes.get().length > 0,
      () =>
        div(
          { class: 'flex shrink-0 flex-col gap-1' },
          list(store.crashes, crash => crash.id, crash => {
            const item = crash.get()
            return crashCard({
              heading: `${item.kind.toUpperCase()} · ${item.packageName ?? 'app'}`,
              summary: item.summary,
              onSend: () => store.sendCrashToChat(item),
            })
          }),
        ),
    ),
    logScrollBox(
      () => filtered.get().length === 0,
      list(
        filtered,
        entry => entry.seq,
        entry => {
          const item = entry.get()
          return logRow({
            ts: item.ts,
            levelLabel: item.level,
            levelClass: LEVEL_COLOR[item.level],
            source: item.tag,
            message: item.message,
          })
        },
        div({ class: 'flex flex-col gap-1' }),
      ),
    ),
  )
}

const deviceToolsView = (kit: Kit, store: AndroidStore) => {
  const darkMode = sig(true)
  const fontScale = sig(1)
  const airplane = sig(false)
  const wifi = sig(true)
  const mobileData = sig(true)
  const gpsLat = sig('37.4220')
  const gpsLon = sig('-122.0841')
  const deepLink = sig('')
  const permPkg = sig('')
  const permName = sig('android.permission.ACCESS_FINE_LOCATION')

  const currentPkg = () => permPkg.get() || store.foreground.get()?.packageName || ''

  return toolsBody(
    infoCard(
      'Foreground app',
      () => store.foreground.get()?.packageName ?? 'Unknown',
      kit.iconButton({ title: 'Refresh foreground app', 'aria-label': 'Refresh foreground app', onClick: () => void store.refreshForeground() }, kit.icon('reload', 'sm')),
      true,
    ),
    div(
      { class: 'flex flex-wrap items-center gap-1.5' },
      toggleButton('Dark mode', () => darkMode.get(), () => {
        const next = !darkMode.get()
        darkMode.set(next)
        void store.applyDeviceSettings({ darkMode: next })
      }),
      toggleButton('@eN overlay', () => store.overlayEnabled.get(), () => void store.toggleOverlay()),
      toggleButton('Airplane', () => airplane.get(), () => {
        const next = !airplane.get()
        airplane.set(next)
        void store.applyDeviceSettings({ airplane: next })
      }),
      toggleButton('Wi-Fi', () => wifi.get(), () => {
        const next = !wifi.get()
        wifi.set(next)
        void store.applyDeviceSettings({ wifi: next })
      }),
      toggleButton('Mobile', () => mobileData.get(), () => {
        const next = !mobileData.get()
        mobileData.set(next)
        void store.applyDeviceSettings({ mobileData: next })
      }),
    ),
    div(
      { class: 'flex items-center gap-1.5' },
      span({ class: 'shrink-0 text-neutral-400' }, 'Font scale'),
      ...FONT_SCALES.map(scale =>
        toggleButton(`${Math.round(scale * 100)}%`, () => fontScale.get() === scale, () => {
          fontScale.set(scale)
          void store.applyDeviceSettings({ fontScale: scale })
        }),
      ),
    ),
    div(
      { class: 'flex items-center gap-1.5' },
      span({ class: 'shrink-0 text-neutral-400' }, 'GPS'),
      textField({ placeholder: 'Lat', ariaLabel: 'Mock GPS latitude', value: gpsLat, grow: false, onInput: value => gpsLat.set(value) }),
      textField({ placeholder: 'Lon', ariaLabel: 'Mock GPS longitude', value: gpsLon, grow: false, onInput: value => gpsLon.set(value) }),
      actionButton({
        label: 'Set',
        onClick: () => {
          const lat = Number(gpsLat.get())
          const lon = Number(gpsLon.get())
          if (Number.isFinite(lat) && Number.isFinite(lon)) void store.applyDeviceSettings({ gps: { lat, lon } })
        },
      }),
    ),
    div(
      { class: 'flex items-center gap-1.5' },
      textField({
        placeholder: 'myapp://screen/42',
        ariaLabel: 'Deep link URI',
        value: deepLink,
        onInput: value => deepLink.set(value),
        onEnter: () => void store.openDeepLink(deepLink.get()),
      }),
      actionButton({
        label: 'Open URI',
        onClick: () => void store.openDeepLink(deepLink.get()),
      }),
    ),
    toolsCard(
      div(
        { class: 'flex items-center gap-1.5' },
        textField({
          placeholder: 'com.example.app',
          ariaLabel: 'App package name',
          value: currentPkg,
          onInput: value => permPkg.set(value),
        }),
        actionButton({
          label: 'Clear data',
          tone: 'danger',
          onClick: () => void store.clearAppData(currentPkg()),
        }),
      ),
      div(
        { class: 'flex items-center gap-1.5' },
        textField({
          placeholder: 'android.permission.CAMERA',
          ariaLabel: 'Permission name',
          value: permName,
          onInput: value => permName.set(value),
        }),
        actionButton({
          label: 'Grant',
          onClick: () => void store.changePermission(currentPkg(), permName.get(), 'grant'),
        }),
        actionButton({
          label: 'Revoke',
          onClick: () => void store.changePermission(currentPkg(), permName.get(), 'revoke'),
        }),
      ),
    ),
  )
}

const toggleDrawer = (tab: DrawerTab, store: AndroidStore) => {
  const next: DrawerTab = store.drawerTab.get() === tab ? 'closed' : tab
  store.drawerTab.set(next)
  const serial = store.selectedSerial.get()
  if (next === 'logcat' && serial) void store.setLogSubscription(serial, true)
  if (next === 'tools') void store.refreshForeground()
}

const toolsDrawer = (kit: Kit, store: AndroidStore) =>
  div(
    { class: 'flex shrink-0 flex-col border-t border-neutral-800' },
    barRow(
      div(
        { class: 'flex items-center gap-1' },
        drawerTabButton({
          label: 'Logcat',
          active: () => store.drawerTab.get() === 'logcat',
          badge: () => store.crashes.get().length,
          onClick: () => toggleDrawer('logcat', store),
        }),
        drawerTabButton({
          label: 'Device Tools',
          active: () => store.drawerTab.get() === 'tools',
          onClick: () => toggleDrawer('tools', store),
        }),
      ),
      show(
        () => store.drawerTab.get() !== 'closed',
        () => kit.iconButton({ title: 'Collapse drawer', 'aria-label': 'Collapse drawer', onClick: () => store.drawerTab.set('closed') }, kit.icon('x', 'xs')),
      ),
    ),
    show(
      () => store.drawerTab.get() === 'logcat',
      () => div({ class: 'flex h-64 flex-col border-t border-neutral-800' }, logcatView(kit, store)),
    ),
    show(
      () => store.drawerTab.get() === 'tools',
      () => div({ class: 'flex h-64 flex-col border-t border-neutral-800' }, deviceToolsView(kit, store)),
    ),
  )

export { toolsDrawer }
