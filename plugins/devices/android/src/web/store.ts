import { attachmentsUpload } from '@sand/attachments/contract'
import { composer } from '@sand/composer/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { filesList } from '@sand/project/contract'
import { toastsOf } from '@sand/toasts/contract'
import { uploadBlob } from '@sand/transfers/contract'
import { sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import {
  androidAppAction,
  androidBuildChange,
  androidBuildRun,
  androidBuildStatus,
  androidDeviceBoot,
  androidDeviceConnect,
  androidDeviceStop,
  androidDevicesChange,
  androidDevicesList,
  androidEnv,
  androidLogBatch,
  androidLogsClear,
  androidLogsSubscribe,
  androidLogsTail,
  androidSnapshotLoad,
  androidSnapshotSave,
  androidUiAction,
  androidUiSnapshot,
  type AndroidAvd,
  type AndroidDevice,
  type AndroidEnv,
  type AndroidKey,
  type BuildStatus,
  type CrashReport,
  type DeviceSettings,
  type ForegroundApp,
  type LogEntry,
  type LogLevel,
  type UiSnapshot,
} from '../contract'

type DrawerTab = 'closed' | 'logcat' | 'tools'

const MAX_LOG_ENTRIES = 400
const LOG_ORDER: Record<LogLevel, number> = { V: 0, D: 1, I: 2, W: 3, E: 4, F: 5 }
const ANDROID_MARKERS = new Set(['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'AndroidManifest.xml'])

const isAndroidFileList = (files: string[]) =>
  files.some(file => {
    const normalized = file.replace(/\\/g, '/')
    const parts = normalized.split('/')
    const base = parts.at(-1) ?? normalized
    if (ANDROID_MARKERS.has(base) && parts.length <= 4) return true
    return normalized === 'app/build.gradle' || normalized === 'app/build.gradle.kts' || normalized === 'android/app/build.gradle' || normalized === 'android/app/build.gradle.kts'
  })

const filterLogs = (entries: LogEntry[], level: LogLevel, query: string) => {
  const minRank = LOG_ORDER[level]
  const needle = query.trim().toLowerCase()
  return entries.filter(entry => {
    if (LOG_ORDER[entry.level] < minRank) return false
    if (!needle) return true
    return (
      entry.tag.toLowerCase().includes(needle) ||
      entry.message.toLowerCase().includes(needle) ||
      (entry.packageName?.toLowerCase().includes(needle) ?? false)
    )
  })
}

const formatCrashForChat = (crash: CrashReport) => {
  const header = `Android ${crash.kind.toUpperCase()} crash${crash.packageName ? ` in \`${crash.packageName}\`` : ''}: ${crash.summary}`
  const trace = crash.stack.slice(0, 24).join('\n')
  return trace ? `${header}\n\`\`\`\n${trace}\n\`\`\`` : header
}

const base64ToBytes = (encoded: string) => {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const createAndroidStore = (ctx: Context, wire: Wire) => {
  const toasts = toastsOf(ctx)
  const notify = (title: string) => toasts.show({ tone: 'neutral', title })
  const devices = sig<AndroidDevice[]>([])
  const avds = sig<AndroidAvd[]>([])
  const env = sig<AndroidEnv | undefined>(undefined)
  const selectedSerial = sig<string | undefined>(undefined)
  const buildStatus = sig<BuildStatus | undefined>(undefined)
  const foreground = sig<ForegroundApp | undefined>(undefined)
  const uiSnapshot = sig<UiSnapshot | undefined>(undefined)
  const overlayEnabled = sig(false)
  const logs = sig<LogEntry[]>([])
  const crashes = sig<CrashReport[]>([])
  const logLevel = sig<LogLevel>('I')
  const logQuery = sig('')
  const drawerTab = sig<DrawerTab>('closed')
  const pipOpen = sig(false)
  const busy = sig<string | undefined>(undefined)
  const workspaceVersion = sig(0)

  const workspaceChecks = new Map<string, boolean>()
  const workspacePending = new Set<string>()
  let activeDevice: string | undefined
  let subscribedSerial: string | undefined

  const syncSelection = (list: AndroidDevice[]) => {
    const current = selectedSerial.get()
    if (current && list.some(item => item.serial === current)) return
    const online = list.find(item => item.state === 'online') ?? list[0]
    selectedSerial.set(online?.serial)
  }

  const refreshDevices = async (device?: string) => {
    activeDevice = device ?? activeDevice
    try {
      const inventory = await wire.call(androidDevicesList, {}, activeDevice)
      devices.set(inventory.devices)
      avds.set(inventory.avds)
      syncSelection(inventory.devices)
    } catch {}
  }

  const refreshEnv = async (device?: string) => {
    activeDevice = device ?? activeDevice
    try {
      env.set(await wire.call(androidEnv, {}, activeDevice))
    } catch {}
  }

  const refreshBuild = async (cwd?: string, device?: string) => {
    activeDevice = device ?? activeDevice
    try {
      buildStatus.set(await wire.call(androidBuildStatus, cwd ? { cwd } : {}, activeDevice))
    } catch {}
  }

  const isAndroidWorkspace = (cwd: string | undefined, device?: string) => {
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
          workspaceChecks.set(key, isAndroidFileList(files))
          workspaceVersion.update(n => n + 1)
        })
        .catch(() => {
          workspaceChecks.set(key, false)
        })
        .finally(() => workspacePending.delete(key))
    }
    return false
  }

  const hasActiveDevices = () => devices.get().length > 0

  const bootAvd = async (avd: string, snapshot?: string) => {
    busy.set(`Booting ${avd}…`)
    try {
      const started = await wire.call(androidDeviceBoot, { avd, ...(snapshot && { snapshot }) }, activeDevice)
      selectedSerial.set(started.serial)
      await refreshDevices()
    } catch (error) {
      toasts.error(`Failed to boot ${avd}`, error)
    } finally {
      busy.set(undefined)
    }
  }

  const stopDevice = async (serial: string) => {
    busy.set(`Stopping ${serial}…`)
    try {
      await wire.call(androidDeviceStop, { serial }, activeDevice)
      await refreshDevices()
    } catch (error) {
      toasts.error(`Failed to stop ${serial}`, error)
    } finally {
      busy.set(undefined)
    }
  }

  const connectWireless = async (address: string) => {
    const trimmed = address.trim()
    if (!trimmed) return
    busy.set(`Connecting ${trimmed}…`)
    try {
      const res = await wire.call(androidDeviceConnect, { address: trimmed }, activeDevice)
      selectedSerial.set(res.serial)
      await refreshDevices()
    } catch (error) {
      toasts.error('Wireless ADB connect failed', error)
    } finally {
      busy.set(undefined)
    }
  }

  const saveSnapshot = async (serial: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    try {
      await wire.call(androidSnapshotSave, { serial, name: trimmed }, activeDevice)
      notify(`Saved snapshot "${trimmed}"`)
    } catch (error) {
      toasts.error('Snapshot save failed', error)
    }
  }

  const loadSnapshot = async (serial: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    try {
      await wire.call(androidSnapshotLoad, { serial, name: trimmed }, activeDevice)
      notify(`Loaded snapshot "${trimmed}"`)
    } catch (error) {
      toasts.error('Snapshot load failed', error)
    }
  }

  const refreshUiSnapshot = async () => {
    const serial = selectedSerial.get()
    if (!serial) return
    try {
      uiSnapshot.set(await wire.call(androidUiSnapshot, { serial }, activeDevice))
    } catch (error) {
      toasts.error('UI inspection failed', error)
    }
  }

  const toggleOverlay = async () => {
    const next = !overlayEnabled.get()
    overlayEnabled.set(next)
    if (next) await refreshUiSnapshot()
  }

  const tapRef = async (ref: string) => {
    const serial = selectedSerial.get()
    if (!serial) return
    try {
      const res = await wire.call(androidUiAction, { serial, action: 'tap', ref }, activeDevice)
      if (res.snapshot) uiSnapshot.set(res.snapshot)
    } catch (error) {
      toasts.error(`Tap ${ref} failed`, error)
    }
  }

  const runBuild = async (cwd: string, action: 'build' | 'test' | 'install_run') => {
    const serial = selectedSerial.get()
    try {
      const status = await wire.call(androidBuildRun, { cwd, action, ...(serial && { serial }) }, activeDevice)
      buildStatus.set(status)
    } catch (error) {
      toasts.error(`Android ${action} failed`, error)
    }
  }

  const screenshotToChat = async () => {
    const serial = selectedSerial.get()
    if (!serial) return
    try {
      const res = await wire.call(androidUiAction, { serial, action: 'screenshot', annotate: overlayEnabled.get() }, activeDevice)
      if (!res.imageBase64) return
      const mime = res.mimeType ?? 'image/png'
      const blob = new Blob([base64ToBytes(res.imageBase64)], { type: mime })
      const comp = ctx.get(composer)
      if (comp) {
        const transfer = await uploadBlob((path, init) => wire.fetch(path, init, activeDevice), blob)
        const uploaded = await wire.call(attachmentsUpload, { ...transfer, name: `android-${serial}.png` }, activeDevice)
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

  const sendCrashToChat = (crash: CrashReport) => {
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

  const setLogSubscription = async (serial: string | undefined, active: boolean) => {
    if (subscribedSerial && (!active || subscribedSerial !== serial)) {
      const prev = subscribedSerial
      subscribedSerial = undefined
      await wire.call(androidLogsSubscribe, { serial: prev, active: false }, activeDevice).catch(() => {})
    }
    if (!active || !serial) return
    subscribedSerial = serial
    try {
      const tail = await wire.call(androidLogsTail, { serial, limit: 150 }, activeDevice)
      logs.set(tail.entries.slice(-MAX_LOG_ENTRIES))
      crashes.set(tail.crashes)
      await wire.call(androidLogsSubscribe, { serial, active: true, level: logLevel.get() }, activeDevice)
    } catch {}
  }

  const clearLogs = async () => {
    const serial = selectedSerial.get()
    logs.set([])
    crashes.set([])
    if (!serial) return
    await wire.call(androidLogsClear, { serial }, activeDevice).catch(() => {})
  }

  const refreshForeground = async () => {
    const serial = selectedSerial.get()
    if (!serial) return
    try {
      const res = await wire.call(androidAppAction, { serial, action: 'foreground' }, activeDevice)
      foreground.set(res.foreground)
    } catch {}
  }

  const applyDeviceSettings = async (settings: DeviceSettings) => {
    const serial = selectedSerial.get()
    if (!serial) return
    try {
      const res = await wire.call(androidAppAction, { serial, action: 'device_settings', settings }, activeDevice)
      if (!res.ok && res.detail) toasts.error('Device setting failed', res.detail)
    } catch (error) {
      toasts.error('Device setting failed', error)
    }
  }

  const openDeepLink = async (uri: string) => {
    const serial = selectedSerial.get()
    const trimmed = uri.trim()
    if (!serial || !trimmed) return
    try {
      await wire.call(androidAppAction, { serial, action: 'deep_link', uri: trimmed }, activeDevice)
      notify(`Opened ${trimmed}`)
    } catch (error) {
      toasts.error('Deep link failed', error)
    }
  }

  const changePermission = async (packageName: string, permission: string, mode: 'grant' | 'revoke') => {
    const serial = selectedSerial.get()
    const pkg = packageName.trim()
    const perm = permission.trim()
    if (!serial || !pkg || !perm) return
    try {
      await wire.call(
        androidAppAction,
        { serial, action: 'permissions', packageName: pkg, ...(mode === 'grant' ? { grant: [perm] } : { revoke: [perm] }) },
        activeDevice,
      )
      notify(`${mode === 'grant' ? 'Granted' : 'Revoked'} ${perm}`)
    } catch (error) {
      toasts.error('Permission change failed', error)
    }
  }

  const clearAppData = async (packageName: string) => {
    const serial = selectedSerial.get()
    const pkg = packageName.trim()
    if (!serial || !pkg) return
    try {
      await wire.call(androidAppAction, { serial, action: 'clear_data', packageName: pkg }, activeDevice)
      notify(`Cleared data for ${pkg}`)
    } catch (error) {
      toasts.error('Clear data failed', error)
    }
  }

  const sendHardwareKey = (send: (key: AndroidKey) => Promise<unknown>, key: AndroidKey) => void send(key)

  ctx.effect(() =>
    wire.on(androidDevicesChange, inventory => {
      devices.set(inventory.devices)
      avds.set(inventory.avds)
      syncSelection(inventory.devices)
    }),
  )

  ctx.effect(() =>
    wire.on(androidBuildChange, status => {
      buildStatus.set(status)
    }),
  )

  ctx.effect(() =>
    wire.on(androidLogBatch, batch => {
      if (batch.serial !== selectedSerial.get()) return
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
    devices,
    avds,
    env,
    selectedSerial,
    buildStatus,
    foreground,
    uiSnapshot,
    overlayEnabled,
    logs,
    crashes,
    logLevel,
    logQuery,
    drawerTab,
    pipOpen,
    busy,
    hasActiveDevices,
    isAndroidWorkspace,
    refreshDevices,
    refreshEnv,
    refreshBuild,
    bootAvd,
    stopDevice,
    connectWireless,
    saveSnapshot,
    loadSnapshot,
    refreshUiSnapshot,
    toggleOverlay,
    tapRef,
    runBuild,
    screenshotToChat,
    sendCrashToChat,
    setLogSubscription,
    clearLogs,
    refreshForeground,
    applyDeviceSettings,
    openDeepLink,
    changePermission,
    clearAppData,
    sendHardwareKey,
  }
}

type AndroidStore = ReturnType<typeof createAndroidStore>

export { createAndroidStore, filterLogs, formatCrashForChat, isAndroidFileList, type AndroidStore, type DrawerTab }
