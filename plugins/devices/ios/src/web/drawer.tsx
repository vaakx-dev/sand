import { actionButton, Drawer, LogRow, CrashCard, ToolIcon, textField, toggleButton, toolsBody, toolsCard } from '@sand/device-screen/web'
import { sig, useSignal } from '@sand/reactive'
import { createElement, useMemo } from 'react'
import type { IosAppearance, IosLogLevel, IosPrivacyAction } from '../contract'
import { filterLogs, type DrawerTab, type IosStore } from './store'

const LOG_LEVELS: readonly IosLogLevel[] = ['debug', 'info', 'default', 'error', 'fault']

const LEVEL_COLOR: Record<IosLogLevel, string> = {
  debug: 'text-neutral-500',
  info: 'text-neutral-400',
  default: 'text-neutral-200',
  error: 'text-danger-400',
  fault: 'text-danger-400 font-semibold',
}

const LEVEL_SHORT: Record<IosLogLevel, string> = {
  debug: 'D',
  info: 'I',
  default: 'N',
  error: 'E',
  fault: 'F',
}

function Logs({ store }: { store: IosStore }) {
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
            const id = store.selectedUdid.get()
            if (id) void store.setLogSubscription(id, true)
          }}
        >
          {LOG_LEVELS.map(value => (
            <option key={value}>{value}</option>
          ))}
        </select>
        {textField({
          placeholder: 'Filter process, subsystem, or text',
          ariaLabel: 'Filter iOS logs',
          value: query,
          onInput: value => store.logQuery.set(value),
        })}
        <ToolIcon title="Clear logs" name="trash" onClick={() => void store.clearLogs()} />
      </div>
      {crashes.map(item => (
        <CrashCard
          key={item.id}
          heading={`${item.exception ?? 'CRASH'} · ${item.process ?? item.bundleId ?? 'app'}`}
          summary={item.summary}
          onSend={() => store.sendCrashToChat(item)}
        />
      ))}
      <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-neutral-800 bg-neutral-950 p-1.5">
        {!filtered.length && <p className="py-4 text-center text-xs text-neutral-500">No log entries matching filter</p>}
        <div className="flex flex-col gap-1">
          {filtered.map(item => (
            <LogRow
              key={item.seq}
              ts={item.ts}
              levelLabel={LEVEL_SHORT[item.level]}
              levelClass={LEVEL_COLOR[item.level]}
              source={item.process}
              message={item.message}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function deviceToolsView(store: IosStore) {
  const appearance = sig<IosAppearance>('dark')
  const deepLink = sig('')
  const gpsLat = sig('37.3346')
  const gpsLon = sig('-122.0090')
  const bundleId = sig('')
  const privacyService = sig('location')
  const pushText = sig('')

  const currentBundleId = () => bundleId.get() || store.buildStatus.get()?.bundleId || ''
  const runPrivacy = (action: IosPrivacyAction) => void store.changePrivacy(currentBundleId(), privacyService.get(), action)

  return toolsBody(
    createElement(
      'div',
      { className: 'flex flex-wrap items-center gap-1.5' },
      toggleButton(
        'Dark',
        () => appearance.get() === 'dark',
        () => {
          appearance.set('dark')
          void store.setAppearance('dark')
        },
      ),
      toggleButton(
        'Light',
        () => appearance.get() === 'light',
        () => {
          appearance.set('light')
          void store.setAppearance('light')
        },
      ),
      toggleButton(
        '@eN overlay',
        () => store.overlayEnabled.get(),
        () => void store.toggleOverlay(),
      ),
      actionButton({
        label: '9:41 Status Bar',
        title: 'Override status bar to 9:41, 5G, full battery',
        onClick: () =>
          void store.setStatusBar({
            time: '9:41',
            dataNetwork: '5g',
            wifiMode: 'active',
            wifiBars: 3,
            cellularMode: 'active',
            cellularBars: 4,
            batteryState: 'charged',
            batteryLevel: 100,
          }),
      }),
      actionButton({
        label: 'Clear bar',
        title: 'Clear status bar overrides',
        onClick: () => void store.setStatusBar({ clear: true }),
      }),
    ),
    createElement(
      'div',
      { className: 'flex items-center gap-1.5' },
      textField({
        placeholder: 'example://orders/42',
        ariaLabel: 'Deep or universal link URL',
        value: deepLink,
        onInput: value => deepLink.set(value),
        onEnter: () => void store.openUrl(deepLink.get()),
      }),
      actionButton({
        label: 'Open URL',
        onClick: () => void store.openUrl(deepLink.get()),
      }),
    ),
    createElement(
      'div',
      { className: 'flex items-center gap-1.5' },
      createElement('span', { className: 'shrink-0 text-neutral-400' }, 'GPS'),
      textField({ placeholder: 'Lat', ariaLabel: 'Mock GPS latitude', value: gpsLat, grow: false, onInput: value => gpsLat.set(value) }),
      textField({ placeholder: 'Lon', ariaLabel: 'Mock GPS longitude', value: gpsLon, grow: false, onInput: value => gpsLon.set(value) }),
      actionButton({
        label: 'Set',
        onClick: () => void store.setLocation(Number(gpsLat.get()), Number(gpsLon.get())),
      }),
    ),
    createElement(
      'div',
      { className: 'flex items-center gap-1.5' },
      createElement('span', { className: 'shrink-0 text-neutral-400' }, 'Clip'),
      textField({
        placeholder: 'Simulator clipboard text',
        ariaLabel: 'Simulator clipboard text',
        value: store.clipboardText,
        onInput: value => store.clipboardText.set(value),
        onEnter: () => void store.setClipboard(store.clipboardText.get()),
      }),
      actionButton({ label: 'Get', onClick: () => void store.getClipboard() }),
      actionButton({ label: 'Set', onClick: () => void store.setClipboard(store.clipboardText.get()) }),
    ),
    toolsCard(
      textField({
        placeholder: 'com.example.app',
        ariaLabel: 'App bundle identifier',
        value: currentBundleId,
        onInput: value => bundleId.set(value),
      }),
      createElement(
        'div',
        { className: 'flex items-center gap-1.5' },
        textField({
          placeholder: 'location / photos / camera',
          ariaLabel: 'Privacy service name',
          value: privacyService,
          onInput: value => privacyService.set(value),
        }),
        actionButton({ label: 'Grant', onClick: () => runPrivacy('grant') }),
        actionButton({ label: 'Revoke', onClick: () => runPrivacy('revoke') }),
        actionButton({ label: 'Reset', onClick: () => runPrivacy('reset') }),
      ),
      createElement(
        'div',
        { className: 'flex items-center gap-1.5' },
        textField({
          placeholder: 'Push alert text or {"aps":{...}}',
          ariaLabel: 'Simulated push notification payload',
          value: pushText,
          onInput: value => pushText.set(value),
          onEnter: () => void store.sendPush(currentBundleId(), pushText.get()),
        }),
        actionButton({
          label: 'Send push',
          onClick: () => void store.sendPush(currentBundleId(), pushText.get()),
        }),
      ),
    ),
  )
}

function toggleDrawer(tab: DrawerTab, store: IosStore) {
  const next: DrawerTab = store.drawerTab.get() === tab ? 'closed' : tab
  store.drawerTab.set(next)
  const udid = store.selectedUdid.get()
  if (next === 'logs' && udid) void store.setLogSubscription(udid, true)
  else if (next !== 'logs') void store.setLogSubscription(udid, false)
}

export function ToolsDrawer({ store }: { store: IosStore }) {
  const tab = useSignal(store.drawerTab)
  const crashes = useSignal(store.crashes)
  const tools = useMemo(() => (tab === 'tools' ? deviceToolsView(store) : null), [store, tab])
  return (
    <Drawer
      tab={tab}
      label="Logs"
      crashes={crashes.length}
      logs={() => toggleDrawer('logs', store)}
      tools={() => toggleDrawer('tools', store)}
      close={() => toggleDrawer(tab, store)}
    >
      {tab === 'logs' ? <Logs store={store} /> : tools}
    </Drawer>
  )
}
