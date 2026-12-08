import type { Kit } from '@sand/ui-kit/contract'
import { button, derive, div, list, option, p, select, show, sig, span } from '@vaakx-dev/vrui'
import type { CrashReport, LogEntry, LogLevel } from '../contract'
import { actionButton, barRow, infoCard, textField, toggleButton } from './controls'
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

const crashCard = (store: AndroidStore, crash: CrashReport) =>
  div(
    { class: 'flex flex-col gap-1 rounded-md border border-danger-500/40 bg-danger-950/30 p-2 text-xs' },
    div(
      { class: 'flex items-center justify-between gap-2' },
      span({ class: 'min-w-0 truncate font-semibold text-danger-400' }, `${crash.kind.toUpperCase()} · ${crash.packageName ?? 'app'}`),
      actionButton({
        label: 'Send crash to chat',
        tone: 'primary',
        onClick: () => store.sendCrashToChat(crash),
      }),
    ),
    p({ class: 'line-clamp-2 font-mono text-xs text-neutral-200' }, crash.summary),
  )

const shortTs = (ts: string) => ts.match(/\d{2}:\d{2}:\d{2}/)?.[0] ?? ts

const logRow = (entry: LogEntry) =>
  div(
    { class: 'flex items-baseline gap-1.5 font-mono text-xs leading-snug' },
    span({ class: 'shrink-0 text-neutral-500 tabular-nums' }, shortTs(entry.ts)),
    span({ class: ['w-3 shrink-0 text-center', LEVEL_COLOR[entry.level]] }, entry.level),
    span({ class: 'w-24 shrink-0 truncate text-neutral-400' }, entry.tag),
    span({ class: 'min-w-0 flex-1 break-words text-neutral-200' }, entry.message),
  )

const logcatView = (kit: Kit, store: AndroidStore) => {
  const filtered = derive(() => filterLogs(store.logs.get(), store.logLevel.get(), store.logQuery.get()))
  return div(
    { class: 'flex min-h-0 flex-1 flex-col gap-1.5 p-2' },
    div(
      { class: 'flex shrink-0 items-center gap-1.5' },
      select(
        {
          'aria-label': 'Minimum log level',
          class: 'ui-input h-6 rounded px-1.5 text-xs text-neutral-100',
          onChange: event => {
            const next = (event.currentTarget as HTMLSelectElement).value as LogLevel
            store.logLevel.set(next)
            const serial = store.selectedSerial.get()
            if (serial) void store.setLogSubscription(serial, true)
          },
        },
        ...LOG_LEVELS.map(level => option({ value: level, selected: () => store.logLevel.get() === level }, level)),
      ),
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
          list(store.crashes, crash => crash.id, crash => crashCard(store, crash.get())),
        ),
    ),
    div(
      { class: 'min-h-0 flex-1 overflow-y-auto rounded-md border border-neutral-800 bg-neutral-950 p-1.5' },
      show(
        () => filtered.get().length === 0,
        () => p({ class: 'py-4 text-center text-xs text-neutral-500' }, 'No log entries matching filter'),
      ),
      list(filtered, entry => entry.seq, entry => logRow(entry.get()), div({ class: 'flex flex-col gap-1' })),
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

  return div(
    { class: 'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 text-xs' },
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
    div(
      { class: 'flex flex-col gap-1.5 rounded-md border border-neutral-800 bg-neutral-900 p-2' },
      div(
        { class: 'flex items-center gap-1.5' },
        textField({
          placeholder: 'com.example.app',
          ariaLabel: 'App package name',
          value: () => permPkg.get() || store.foreground.get()?.packageName || '',
          onInput: value => permPkg.set(value),
        }),
        actionButton({
          label: 'Clear data',
          tone: 'danger',
          onClick: () => void store.clearAppData(permPkg.get() || store.foreground.get()?.packageName || ''),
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
          onClick: () => void store.changePermission(permPkg.get() || store.foreground.get()?.packageName || '', permName.get(), 'grant'),
        }),
        actionButton({
          label: 'Revoke',
          onClick: () => void store.changePermission(permPkg.get() || store.foreground.get()?.packageName || '', permName.get(), 'revoke'),
        }),
      ),
    ),
  )
}

const drawerTabButton = (label: string, tab: DrawerTab, store: AndroidStore, badge?: () => number) =>
  button(
    {
      type: 'button',
      class: () => [
        'inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium',
        store.drawerTab.get() === tab ? 'bg-neutral-800 text-neutral-100' : 'text-neutral-400 hover:text-neutral-200',
      ],
      onClick: () => {
        const next: DrawerTab = store.drawerTab.get() === tab ? 'closed' : tab
        store.drawerTab.set(next)
        const serial = store.selectedSerial.get()
        if (next === 'logcat' && serial) void store.setLogSubscription(serial, true)
        if (next === 'tools' && serial) void store.refreshForeground()
      },
    },
    label,
    badge
      ? show(
          () => badge() > 0,
          () => span({ class: 'rounded bg-danger-500/20 px-1 text-xs font-semibold text-danger-400 tabular-nums' }, () => String(badge())),
        )
      : undefined,
  )

const toolsDrawer = (kit: Kit, store: AndroidStore) =>
  div(
    { class: 'flex shrink-0 flex-col border-t border-neutral-800' },
    barRow(
      div(
        { class: 'flex items-center gap-1' },
        drawerTabButton('Logcat', 'logcat', store, () => store.crashes.get().length),
        drawerTabButton('Device Tools', 'tools', store),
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
