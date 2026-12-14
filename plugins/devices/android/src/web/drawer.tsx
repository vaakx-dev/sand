import { actionButton, Drawer, LogRow, CrashCard, ToolIcon, textField, toggleButton, toolsBody, toolsCard, infoCard } from '@sand/device-screen/web'
import { sig, useSignal } from '@sand/reactive'
import { createElement, useMemo } from 'react'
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

function Logs({ store }: { store: AndroidStore }) {
  const level = useSignal(store.logLevel)
  const query = useSignal(store.logQuery)
  const logs = useSignal(store.logs)
  const crashes = useSignal(store.crashes)
  const filtered = useMemo(() => filterLogs(logs, level, query), [logs, level, query])
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-2">
      <div className="flex shrink-0 items-center gap-1.5">
        <select
          aria-label="Minimum log level"
          className="ui-input h-6 rounded px-1.5 text-xs text-neutral-100"
          value={level}
          onChange={event => {
            store.logLevel.set(event.target.value as typeof level)
            const id = store.selectedSerial.get()
            if (id) void store.setLogSubscription(id, true)
          }}
        >
          {LOG_LEVELS.map(value => (
            <option key={value}>{value}</option>
          ))}
        </select>
        {textField({ placeholder: 'Filter tag, package, or text', ariaLabel: 'Filter logcat', value: query, onInput: value => store.logQuery.set(value) })}
        <ToolIcon title="Clear logs" name="trash" onClick={() => void store.clearLogs()} />
      </div>
      {crashes.map(item => (
        <CrashCard
          key={item.id}
          heading={`${item.kind.toUpperCase()} · ${item.packageName ?? 'app'}`}
          summary={item.summary}
          onSend={() => store.sendCrashToChat(item)}
        />
      ))}
      <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-neutral-800 bg-neutral-950 p-1.5">
        {!filtered.length && <p className="py-4 text-center text-xs text-neutral-500">No log entries matching filter</p>}
        <div className="flex flex-col gap-1">
          {filtered.map(item => (
            <LogRow key={item.seq} ts={item.ts} levelLabel={item.level} levelClass={LEVEL_COLOR[item.level]} source={item.tag} message={item.message} />
          ))}
        </div>
      </div>
    </div>
  )
}

const deviceToolsView = (store: AndroidStore) => {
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
      <ToolIcon title="Refresh foreground app" name="reload" onClick={() => void store.refreshForeground()} />,
      true,
    ),
    createElement(
      'div',
      { className: 'flex flex-wrap items-center gap-1.5' },
      toggleButton(
        'Dark mode',
        () => darkMode.get(),
        () => {
          const next = !darkMode.get()
          darkMode.set(next)
          void store.applyDeviceSettings({ darkMode: next })
        },
      ),
      toggleButton(
        '@eN overlay',
        () => store.overlayEnabled.get(),
        () => void store.toggleOverlay(),
      ),
      toggleButton(
        'Airplane',
        () => airplane.get(),
        () => {
          const next = !airplane.get()
          airplane.set(next)
          void store.applyDeviceSettings({ airplane: next })
        },
      ),
      toggleButton(
        'Wi-Fi',
        () => wifi.get(),
        () => {
          const next = !wifi.get()
          wifi.set(next)
          void store.applyDeviceSettings({ wifi: next })
        },
      ),
      toggleButton(
        'Mobile',
        () => mobileData.get(),
        () => {
          const next = !mobileData.get()
          mobileData.set(next)
          void store.applyDeviceSettings({ mobileData: next })
        },
      ),
    ),
    createElement(
      'div',
      { className: 'flex items-center gap-1.5' },
      createElement('span', { className: 'shrink-0 text-neutral-400' }, 'Font scale'),
      ...FONT_SCALES.map(scale =>
        toggleButton(
          `${Math.round(scale * 100)}%`,
          () => fontScale.get() === scale,
          () => {
            fontScale.set(scale)
            void store.applyDeviceSettings({ fontScale: scale })
          },
        ),
      ),
    ),
    createElement(
      'div',
      { className: 'flex items-center gap-1.5' },
      createElement('span', { className: 'shrink-0 text-neutral-400' }, 'GPS'),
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
    createElement(
      'div',
      { className: 'flex items-center gap-1.5' },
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
      createElement(
        'div',
        { className: 'flex items-center gap-1.5' },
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
      createElement(
        'div',
        { className: 'flex items-center gap-1.5' },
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
  else void store.setLogSubscription(serial, false)
  if (next === 'tools') void store.refreshForeground()
}

export function ToolsDrawer({ store }: { store: AndroidStore }) {
  const tab = useSignal(store.drawerTab)
  const crashes = useSignal(store.crashes)
  const tools = useMemo(() => (tab === 'tools' ? deviceToolsView(store) : null), [store, tab])
  return (
    <Drawer
      tab={tab}
      label="Logcat"
      crashes={crashes.length}
      logs={() => toggleDrawer('logcat', store)}
      tools={() => toggleDrawer('tools', store)}
      close={() => toggleDrawer(tab, store)}
    >
      {tab === 'logcat' ? <Logs store={store} /> : tools}
    </Drawer>
  )
}
