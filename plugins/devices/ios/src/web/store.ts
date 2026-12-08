import { attachmentsUpload } from '@sand/attachments/contract'
import { composer } from '@sand/composer/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { filesList } from '@sand/project/contract'
import { toastsOf } from '@sand/toasts/contract'
import { uploadBlob } from '@sand/transfers/contract'
import { sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import {
  iosAppAction,
  iosBuildChange,
  iosBuildRun,
  iosBuildStatus,
  iosDeviceBoot,
  iosDeviceCreate,
  iosDeviceErase,
  iosDeviceOpen,
  iosDeviceShutdown,
  iosDevicesChange,
  iosDevicesList,
  iosEnv,
  iosLogBatch,
  iosLogsClear,
  iosLogsSubscribe,
  iosLogsTail,
  iosUiAction,
  iosUiSnapshot,
  type IosAppearance,
  type IosBuildStatus,
  type IosCrashReport,
  type IosDeviceType,
  type IosEnv,
  type IosLogEntry,
  type IosLogLevel,
  type IosPrivacyAction,
  type IosRuntime,
  type IosSimulator,
  type IosStatusBar,
  type IosUiSnapshot,
} from '../contract'

type DrawerTab = 'closed' | 'logs' | 'tools'

const MAX_LOG_ENTRIES = 400
const LOG_ORDER: Record<IosLogLevel, number> = { debug: 0, info: 1, default: 2, error: 3, fault: 4 }
const IOS_FILES = new Set(['Package.swift', 'Info.plist'])

function isIosFileList(files: string[]) {
  return files.some(file => {
    const normalized = file.replace(/\\/g, '/')
    const parts = normalized.split('/')
    if (parts.length <= 4 && parts.some(part => part.endsWith('.xcodeproj') || part.endsWith('.xcworkspace'))) return true
    const base = parts.at(-1) ?? normalized
    return IOS_FILES.has(base) && parts.length <= 4
  })
}

function filterLogs(entries: IosLogEntry[], level: IosLogLevel, query: string) {
  const minRank = LOG_ORDER[level]
  const needle = query.trim().toLowerCase()
  return entries.filter(entry => {
    if (LOG_ORDER[entry.level] < minRank) return false
    if (!needle) return true
    return (
      entry.process.toLowerCase().includes(needle) ||
      entry.message.toLowerCase().includes(needle) ||
      (entry.subsystem?.toLowerCase().includes(needle) ?? false) ||
      (entry.category?.toLowerCase().includes(needle) ?? false)
    )
  })
}

function formatCrashForChat(crash: IosCrashReport) {
  const target = crash.process ?? crash.bundleId
  const kind = crash.exception ? `${crash.exception} crash` : 'iOS crash'
  const header = `${kind}${target ? ` in \`${target}\`` : ''}: ${crash.summary}`
  const trace = crash.stack.slice(0, 24).join('\n')
  return trace ? `${header}\n\`\`\`\n${trace}\n\`\`\`` : header
}

function parsePushPayload(raw: string): Record<string, unknown> {
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  return { aps: { alert: trimmed || 'Test notification', sound: 'default' } }
}

function base64ToBytes(encoded: string) {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function createIosStore(ctx: Context, wire: Wire) {
  const toasts = toastsOf(ctx)
  const notify = (title: string) => toasts.show({ tone: 'neutral', title })

  const simulators = sig<IosSimulator[]>([])
  const runtimes = sig<IosRuntime[]>([])
  const deviceTypes = sig<IosDeviceType[]>([])
  const env = sig<IosEnv | undefined>(undefined)
  const selectedUdid = sig<string | undefined>(undefined)
  const buildStatus = sig<IosBuildStatus | undefined>(undefined)
  const uiSnapshot = sig<IosUiSnapshot | undefined>(undefined)
  const overlayEnabled = sig(false)
  const logs = sig<IosLogEntry[]>([])
  const crashes = sig<IosCrashReport[]>([])
  const logLevel = sig<IosLogLevel>('default')
  const logQuery = sig('')
  const drawerTab = sig<DrawerTab>('closed')
  const pipOpen = sig(false)
  const busy = sig<string | undefined>(undefined)
  const clipboardText = sig('')
  const workspaceVersion = sig(0)

  const workspaceChecks = new Map<string, boolean>()
  const workspacePending = new Set<string>()
  let activeDevice: string | undefined
  let subscribedUdid: string | undefined
  let inventoryRevision = 0

  function applyInventory(inventory: { simulators: IosSimulator[]; runtimes: IosRuntime[]; deviceTypes: IosDeviceType[] }) {
    simulators.set(inventory.simulators)
    runtimes.set(inventory.runtimes)
    deviceTypes.set(inventory.deviceTypes)
    syncSelection(inventory.simulators)
  }

  function syncSelection(list: IosSimulator[]) {
    const current = selectedUdid.get()
    if (current && list.some(item => item.udid === current && item.state === 'booted')) return
    const booted = list.find(item => item.state === 'booted')
    selectedUdid.set(booted?.udid)
  }

  async function refreshDevices(device?: string) {
    activeDevice = device ?? activeDevice
    const rev = ++inventoryRevision
    try {
      const inventory = await wire.call(iosDevicesList, {}, activeDevice)
      if (rev !== inventoryRevision) return
      applyInventory(inventory)
    } catch {}
  }

  async function refreshEnv(device?: string, refresh = false) {
    activeDevice = device ?? activeDevice
    try {
      env.set(await wire.call(iosEnv, refresh ? { refresh: true } : {}, activeDevice))
    } catch {}
  }

  async function refreshBuild(cwd?: string, device?: string) {
    activeDevice = device ?? activeDevice
    try {
      buildStatus.set(await wire.call(iosBuildStatus, cwd ? { cwd } : {}, activeDevice))
    } catch {}
  }

  function isIosWorkspace(cwd: string | undefined, device?: string) {
    workspaceVersion.get()
    if (!cwd) return false
    const key = `${device ?? ''}:${cwd}`
    const cached = workspaceChecks.get(key)
    if (cached !== undefined) return cached
    if (!workspacePending.has(key)) {
      workspacePending.add(key)
      void wire
        .call(filesList, { cwd }, device)
        .then(files => {
          workspaceChecks.set(key, isIosFileList(files))
          workspaceVersion.update(n => n + 1)
        })
        .catch(() => {
          workspaceChecks.set(key, false)
        })
        .finally(() => workspacePending.delete(key))
    }
    return false
  }

  function hasActiveSimulators() {
    return simulators.get().some(sim => sim.state === 'booted' || sim.state === 'booting')
  }

  function selectedSimulator() {
    const udid = selectedUdid.get()
    return udid ? simulators.get().find(sim => sim.udid === udid) : undefined
  }

  async function bootSimulator(udid: string, openApp = false) {
    const name = simulators.get().find(sim => sim.udid === udid)?.name ?? udid
    busy.set(`Booting ${name}…`)
    try {
      const started = await wire.call(iosDeviceBoot, { udid, ...(openApp && { openApp }) }, activeDevice)
      selectedUdid.set(started.udid)
      await refreshDevices()
    } catch (error) {
      toasts.error(`Failed to boot ${name}`, error)
    } finally {
      busy.set(undefined)
    }
  }

  async function shutdownSimulator(udid: string) {
    const name = simulators.get().find(sim => sim.udid === udid)?.name ?? udid
    busy.set(`Shutting down ${name}…`)
    try {
      await wire.call(iosDeviceShutdown, { udid }, activeDevice)
      await refreshDevices()
    } catch (error) {
      toasts.error(`Failed to shut down ${name}`, error)
    } finally {
      busy.set(undefined)
    }
  }

  async function eraseSimulator(udid: string) {
    const name = simulators.get().find(sim => sim.udid === udid)?.name ?? udid
    busy.set(`Erasing ${name}…`)
    try {
      await wire.call(iosDeviceErase, { udid }, activeDevice)
      await refreshDevices()
      notify(`Erased ${name}`)
    } catch (error) {
      toasts.error(`Failed to erase ${name}`, error)
    } finally {
      busy.set(undefined)
    }
  }

  async function openSimulatorApp(udid?: string) {
    try {
      await wire.call(iosDeviceOpen, udid ? { udid } : {}, activeDevice)
      notify('Opened Simulator.app')
    } catch (error) {
      toasts.error('Failed to open Simulator.app', error)
    }
  }

  async function createSimulator(name: string, deviceType?: string, runtime?: string) {
    const trimmed = name.trim()
    const dt = deviceType ?? deviceTypes.get()[0]?.identifier ?? env.get()?.deviceTypes[0]?.identifier
    const rt = runtime ?? runtimes.get().find(r => r.available)?.identifier ?? env.get()?.runtimes.find(r => r.available)?.identifier
    if (!trimmed || !dt || !rt) {
      toasts.error('Cannot create simulator', 'No available iOS runtime or device type')
      return
    }
    busy.set(`Creating ${trimmed}…`)
    try {
      const created = await wire.call(iosDeviceCreate, { name: trimmed, deviceType: dt, runtime: rt }, activeDevice)
      await refreshDevices()
      notify(`Created ${created.name}`)
    } catch (error) {
      toasts.error('Failed to create simulator', error)
    } finally {
      busy.set(undefined)
    }
  }

  async function refreshUiSnapshot() {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      uiSnapshot.set(await wire.call(iosUiSnapshot, { udid }, activeDevice))
    } catch (error) {
      toasts.error('UI inspection failed', error)
    }
  }

  async function toggleOverlay() {
    const next = !overlayEnabled.get()
    overlayEnabled.set(next)
    if (next) await refreshUiSnapshot()
  }

  async function tapRef(ref: string) {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      const res = await wire.call(iosUiAction, { udid, action: 'tap', ref }, activeDevice)
      if (res.snapshot) uiSnapshot.set(res.snapshot)
    } catch (error) {
      toasts.error(`Tap ${ref} failed`, error)
    }
  }

  async function runBuild(cwd: string, action: 'build' | 'test' | 'install_run') {
    const udid = selectedUdid.get()
    try {
      const status = await wire.call(iosBuildRun, { cwd, action, ...(udid && { udid }) }, activeDevice)
      buildStatus.set(status)
    } catch (error) {
      toasts.error(`iOS ${action} failed`, error)
    }
  }

  async function screenshotToChat() {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      const res = await wire.call(iosUiAction, { udid, action: 'screenshot', annotate: overlayEnabled.get() }, activeDevice)
      if (!res.imageBase64) return
      const mime = res.mimeType ?? 'image/png'
      const ext = mime === 'image/jpeg' ? 'jpg' : 'png'
      const blob = new Blob([base64ToBytes(res.imageBase64)], { type: mime })
      const comp = ctx.get(composer)
      if (comp) {
        const transfer = await uploadBlob((path, init) => wire.fetch(path, init, activeDevice), blob)
        const uploaded = await wire.call(attachmentsUpload, { ...transfer, name: `ios-${udid.slice(0, 8)}.${ext}` }, activeDevice)
        if ('added' in uploaded) {
          comp.attach([uploaded.added])
          comp.focus()
          notify('Screenshot attached to chat')
          return
        }
      }
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ [mime]: blob })])
        notify('Screenshot copied to clipboard')
      }
    } catch (error) {
      toasts.error('Screenshot failed', error)
    }
  }

  function sendCrashToChat(crash: IosCrashReport) {
    const comp = ctx.get(composer)
    const formatted = formatCrashForChat(crash)
    if (comp) {
      comp.insert(formatted)
      comp.focus()
      notify('Crash inserted into composer')
      return
    }
    void navigator.clipboard?.writeText(formatted)
    notify('Crash copied to clipboard')
  }

  async function setLogSubscription(udid: string | undefined, active: boolean) {
    if (subscribedUdid && (!active || subscribedUdid !== udid)) {
      const prev = subscribedUdid
      subscribedUdid = undefined
      await wire.call(iosLogsSubscribe, { udid: prev, active: false }, activeDevice).catch(() => {})
    }
    if (!active || !udid) return
    subscribedUdid = udid
    try {
      const tail = await wire.call(iosLogsTail, { udid, limit: 150 }, activeDevice)
      logs.set(tail.entries.slice(-MAX_LOG_ENTRIES))
      crashes.set(tail.crashes)
      await wire.call(iosLogsSubscribe, { udid, active: true, level: logLevel.get() }, activeDevice)
    } catch {}
  }

  async function clearLogs() {
    const udid = selectedUdid.get()
    logs.set([])
    crashes.set([])
    if (!udid) return
    await wire.call(iosLogsClear, { udid }, activeDevice).catch(() => {})
  }

  async function setAppearance(appearance: IosAppearance) {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      const res = await wire.call(iosAppAction, { udid, action: 'appearance', appearance }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Appearance failed', res.detail)
      else notify(`Appearance set to ${appearance}`)
    } catch (error) {
      toasts.error('Appearance failed', error)
    }
  }

  async function setStatusBar(statusBar: IosStatusBar) {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      const res = await wire.call(iosAppAction, { udid, action: 'status_bar', statusBar }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Status bar failed', res.detail)
      else notify(statusBar.clear ? 'Status bar cleared' : 'Status bar overridden')
    } catch (error) {
      toasts.error('Status bar failed', error)
    }
  }

  async function openUrl(url: string) {
    const udid = selectedUdid.get()
    const trimmed = url.trim()
    if (!udid || !trimmed) return
    try {
      const res = await wire.call(iosAppAction, { udid, action: 'open_url', url: trimmed }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Open URL failed', res.detail)
      else notify(`Opened ${trimmed}`)
    } catch (error) {
      toasts.error('Open URL failed', error)
    }
  }

  async function changePrivacy(bundleId: string, service: string, privacyAction: IosPrivacyAction) {
    const udid = selectedUdid.get()
    const pkg = bundleId.trim()
    const svc = service.trim()
    if (!udid || !svc) return
    try {
      const res = await wire.call(
        iosAppAction,
        { udid, action: 'privacy', privacyAction, service: svc, ...(pkg && { bundleId: pkg }) },
        activeDevice,
      )
      if (!res.ok && res.detail) toasts.error('Privacy update failed', res.detail)
      else notify(`${privacyAction} ${svc}`)
    } catch (error) {
      toasts.error('Privacy update failed', error)
    }
  }

  async function sendPush(bundleId: string, payloadText: string) {
    const udid = selectedUdid.get()
    const pkg = bundleId.trim()
    if (!udid || !pkg) return
    try {
      const payload = parsePushPayload(payloadText)
      const res = await wire.call(iosAppAction, { udid, action: 'push', bundleId: pkg, payload }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Push failed', res.detail)
      else notify(`Sent push to ${pkg}`)
    } catch (error) {
      toasts.error('Push failed', error)
    }
  }

  async function setLocation(lat: number, lon: number) {
    const udid = selectedUdid.get()
    if (!udid || !Number.isFinite(lat) || !Number.isFinite(lon)) return
    try {
      const res = await wire.call(iosAppAction, { udid, action: 'location', lat, lon }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Location failed', res.detail)
      else notify(`GPS set to ${lat.toFixed(4)}, ${lon.toFixed(4)}`)
    } catch (error) {
      toasts.error('Location failed', error)
    }
  }

  async function getClipboard() {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      const res = await wire.call(iosAppAction, { udid, action: 'clipboard', clipboardMode: 'get' }, activeDevice)
      if (res.text !== undefined) {
        clipboardText.set(res.text)
        notify('Read simulator clipboard')
      }
    } catch (error) {
      toasts.error('Clipboard read failed', error)
    }
  }

  async function setClipboard(text: string) {
    const udid = selectedUdid.get()
    if (!udid) return
    try {
      const res = await wire.call(iosAppAction, { udid, action: 'clipboard', clipboardMode: 'set', text }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Clipboard write failed', res.detail)
      else notify('Copied to simulator clipboard')
    } catch (error) {
      toasts.error('Clipboard write failed', error)
    }
  }

  ctx.effect(() =>
    wire.on(iosDevicesChange, inventory => {
      inventoryRevision++
      applyInventory(inventory)
    }),
  )

  ctx.effect(() =>
    wire.on(iosBuildChange, status => {
      buildStatus.set(status)
    }),
  )

  ctx.effect(() =>
    wire.on(iosLogBatch, batch => {
      if (batch.udid !== selectedUdid.get()) return
      if (batch.entries.length) {
        logs.update(prev => [...prev, ...batch.entries].slice(-MAX_LOG_ENTRIES))
      }
      if (batch.crashes.length) {
        crashes.update(prev => [...prev, ...batch.crashes].slice(-30))
      }
    }),
  )

  const syncOnConnect = () => {
    void refreshDevices()
    void refreshEnv()
  }

  ctx.on(wireHello, syncOnConnect)
  syncOnConnect()

  return {
    simulators,
    runtimes,
    deviceTypes,
    env,
    selectedUdid,
    buildStatus,
    uiSnapshot,
    overlayEnabled,
    logs,
    crashes,
    logLevel,
    logQuery,
    drawerTab,
    pipOpen,
    busy,
    clipboardText,
    hasActiveSimulators,
    selectedSimulator,
    isIosWorkspace,
    refreshDevices,
    refreshEnv,
    refreshBuild,
    bootSimulator,
    shutdownSimulator,
    eraseSimulator,
    openSimulatorApp,
    createSimulator,
    refreshUiSnapshot,
    toggleOverlay,
    tapRef,
    runBuild,
    screenshotToChat,
    sendCrashToChat,
    setLogSubscription,
    clearLogs,
    setAppearance,
    setStatusBar,
    openUrl,
    changePrivacy,
    sendPush,
    setLocation,
    getClipboard,
    setClipboard,
  }
}

type IosStore = ReturnType<typeof createIosStore>

export {
  createIosStore,
  filterLogs,
  formatCrashForChat,
  isIosFileList,
  parsePushPayload,
  type DrawerTab,
  type IosStore,
}
