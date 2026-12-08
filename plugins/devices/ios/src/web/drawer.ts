import {
  actionButton,
  barRow,
  crashCard,
  drawerTabButton,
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

function logsView(kit: Kit, store: IosStore) {
  const filtered = derive(() => filterLogs(store.logs.get(), store.logLevel.get(), store.logQuery.get()))
  return logDrawerBody(
    div(
      { class: 'flex shrink-0 items-center gap-1.5' },
      logLevelSelect({
        levels: LOG_LEVELS,
        current: () => store.logLevel.get(),
        onChange: next => {
          store.logLevel.set(next)
          const udid = store.selectedUdid.get()
          if (udid) void store.setLogSubscription(udid, true)
        },
      }),
      textField({
        placeholder: 'Filter process, subsystem, or text',
        ariaLabel: 'Filter iOS logs',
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
            const current = crash.get()
            return crashCard({
              heading: `${current.exception ?? 'CRASH'} · ${current.process ?? current.bundleId ?? 'app'}`,
              summary: current.summary,
              onSend: () => store.sendCrashToChat(current),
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
            levelLabel: LEVEL_SHORT[item.level],
            levelClass: LEVEL_COLOR[item.level],
            source: item.process,
            message: item.message,
          })
        },
        div({ class: 'flex flex-col gap-1' }),
      ),
    ),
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
    div(
      { class: 'flex flex-wrap items-center gap-1.5' },
      toggleButton('Dark', () => appearance.get() === 'dark', () => {
        appearance.set('dark')
        void store.setAppearance('dark')
      }),
      toggleButton('Light', () => appearance.get() === 'light', () => {
        appearance.set('light')
        void store.setAppearance('light')
      }),
      toggleButton('@eN overlay', () => store.overlayEnabled.get(), () => void store.toggleOverlay()),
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
    div(
      { class: 'flex items-center gap-1.5' },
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
    div(
      { class: 'flex items-center gap-1.5' },
      span({ class: 'shrink-0 text-neutral-400' }, 'GPS'),
      textField({ placeholder: 'Lat', ariaLabel: 'Mock GPS latitude', value: gpsLat, grow: false, onInput: value => gpsLat.set(value) }),
      textField({ placeholder: 'Lon', ariaLabel: 'Mock GPS longitude', value: gpsLon, grow: false, onInput: value => gpsLon.set(value) }),
      actionButton({
        label: 'Set',
        onClick: () => void store.setLocation(Number(gpsLat.get()), Number(gpsLon.get())),
      }),
    ),
    div(
      { class: 'flex items-center gap-1.5' },
      span({ class: 'shrink-0 text-neutral-400' }, 'Clip'),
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
      div(
        { class: 'flex items-center gap-1.5' },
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
      div(
        { class: 'flex items-center gap-1.5' },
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

function toolsDrawer(kit: Kit, store: IosStore) {
  return div(
    { class: 'flex shrink-0 flex-col border-t border-neutral-800' },
    barRow(
      div(
        { class: 'flex items-center gap-1' },
        drawerTabButton({
          label: 'Logs',
          active: () => store.drawerTab.get() === 'logs',
          badge: () => store.crashes.get().length,
          onClick: () => toggleDrawer('logs', store),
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
      () => store.drawerTab.get() === 'logs',
      () => div({ class: 'flex h-64 flex-col border-t border-neutral-800' }, logsView(kit, store)),
    ),
    show(
      () => store.drawerTab.get() === 'tools',
      () => div({ class: 'flex h-64 flex-col border-t border-neutral-800' }, deviceToolsView(store)),
    ),
  )
}

export { toolsDrawer }
