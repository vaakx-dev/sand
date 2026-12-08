import { cli } from '@sand/config/contract'
import { auth, tailscale } from '@sand/devices-contract'
import { hostHttp } from '@sand/host-gateway/contract'
import { hub } from '@sand/host-hub/contract'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import {
  androidAppAction,
  androidBuildChange,
  androidBuildRun,
  androidBuildStatus,
  androidControl,
  androidDeviceBoot,
  androidDeviceConnect,
  androidDevicesChange,
  androidDevicesList,
  androidDeviceStop,
  androidEnv,
  androidLogBatch,
  androidLogsClear,
  androidLogsSubscribe,
  androidLogsTail,
  androidSnapshotLoad,
  androidSnapshotSave,
  androidStreamStart,
  androidStreamStop,
  androidUiAction,
  androidUiSnapshot,
} from '../contract'
import { createAdb } from './adb'
import { type AdbExec, createAppController } from './app'
import { createEmulators } from './emulator'
import { createGradleRunner } from './gradle'
import { createLogcatHub } from './logcat'
import { createSdk } from './sdk'
import { createStreamProxy } from './stream'
import { createUiDriver } from './ui'

const configSchema = z.object({
  sdk_root: z.string().min(1).optional(),
  adb: z.string().min(1).optional(),
  emulator: z.string().min(1).optional(),
  avdmanager: z.string().min(1).optional(),
  scrcpy_server: z.string().min(1).optional(),
})

export default definePlugin({
  name: 'android-host',
  description: 'Manages Android emulators, USB/wireless devices, live H.264 streaming, Gradle builds, UI driving, and logcat',
  inject: { hub, hostHttp, auth, cli },
  config: configSchema,
  apply(ctx, config) {
    const sdk = createSdk(
      {
        sdkRoot: config.sdk_root,
        adb: config.adb,
        emulator: config.emulator,
        avdmanager: config.avdmanager,
        scrcpyServer: config.scrcpy_server,
      },
      ctx.cli.home,
    )
    const adb = createAdb(sdk)
    const adbExec: AdbExec = {
      exec: async (serial, args, options) => {
        const result = await adb.exec(serial, args, options)
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.code ?? 1 }
      },
      execBytes: (serial, args, options) => adb.execBytes(serial, args, options),
      adbBinary: () => sdk.requireAdb(),
    }
    const emulators = createEmulators(sdk, adb)
    const logcat = createLogcatHub({
      adb: adbExec,
      onBatch: batch => ctx.hub.broadcast(androidLogBatch, batch),
    })
    const onMutation = (serial: string) => logcat.markAction(serial)
    const apps = createAppController({ adb: adbExec, onMutation })
    const ui = createUiDriver({ adb: adbExec, apps, onMutation })
    const gradle = createGradleRunner({
      adb: adbExec,
      apps,
      logcat,
      onStatus: status => ctx.hub.broadcast(androidBuildChange, status),
    })
    const stream = createStreamProxy({
      hostHttp: ctx.hostHttp,
      tailscale: () => ctx.get(tailscale),
      adb,
      sdk,
    })

    const listInventory = async () => {
      const devices = await adb.listDevices()
      const avds = await emulators.listAvds(devices)
      return { devices, avds }
    }

    const broadcastInventory = async () => {
      try {
        ctx.hub.broadcast(androidDevicesChange, await listInventory())
      } catch {}
    }

    ctx.effect(() => ctx.hub.handle(androidEnv, ({ refresh }) => sdk.env(refresh)))
    ctx.effect(() => ctx.hub.handle(androidDevicesList, listInventory))
    ctx.effect(() =>
      ctx.hub.handle(androidDeviceBoot, async input => {
        const booted = await emulators.boot(input)
        await broadcastInventory()
        return booted
      }),
    )
    ctx.effect(() =>
      ctx.hub.handle(androidDeviceStop, async ({ serial }) => {
        await stream.stop(serial)
        const result = await emulators.stop(serial)
        await broadcastInventory()
        return result
      }),
    )
    ctx.effect(() =>
      ctx.hub.handle(androidDeviceConnect, async ({ address }) => {
        const result = await adb.connect(address)
        await broadcastInventory()
        return result
      }),
    )
    ctx.effect(() => ctx.hub.handle(androidSnapshotSave, ({ serial, name }) => adb.saveSnapshot(serial, name)))
    ctx.effect(() => ctx.hub.handle(androidSnapshotLoad, ({ serial, name }) => adb.loadSnapshot(serial, name)))
    ctx.effect(() =>
      ctx.hub.handle(androidStreamStart, ({ serial, maxSize, maxFps, bitrate }, caller) =>
        stream.start(serial, caller.device, { maxSize, maxFps, bitrate }),
      ),
    )
    ctx.effect(() => ctx.hub.handle(androidStreamStop, ({ serial }) => stream.stop(serial)))
    ctx.effect(() =>
      ctx.hub.handle(androidControl, async ({ serial, action }) => {
        onMutation(serial)
        return stream.control(serial, action)
      }),
    )
    ctx.effect(() => ctx.hub.handle(androidBuildRun, input => gradle.run(input)))
    ctx.effect(() => ctx.hub.handle(androidBuildStatus, ({ cwd }) => gradle.status(cwd)))
    ctx.effect(() => ctx.hub.handle(androidUiSnapshot, ({ serial }) => ui.snapshot(serial)))
    ctx.effect(() => ctx.hub.handle(androidUiAction, input => ui.act(input)))
    ctx.effect(() => ctx.hub.handle(androidAppAction, input => apps.act(input)))
    ctx.effect(() => ctx.hub.handle(androidLogsTail, input => logcat.tail(input)))
    ctx.effect(() => ctx.hub.handle(androidLogsClear, ({ serial }) => logcat.clear(serial)))
    ctx.effect(() => ctx.hub.handle(androidLogsSubscribe, input => logcat.subscribe(input)))
    ctx.effect(() => ctx.auth.onRevoke(device => stream.revokeDevice(device)))
    ctx.effect(() => () => {
      void stream.dispose()
      void logcat.dispose()
      void emulators.dispose()
    })
  },
})
