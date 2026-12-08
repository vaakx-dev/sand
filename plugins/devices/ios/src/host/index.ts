import { auth, tailscale } from '@sand/devices-contract'
import { hostHttp } from '@sand/host-gateway/contract'
import { hub } from '@sand/host-hub/contract'
import { runCommand } from '@sand/process-tree'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import {
  iosAppAction,
  iosBuildChange,
  iosBuildRun,
  iosBuildStatus,
  iosControl,
  iosDeviceBoot,
  iosDeviceCreate,
  iosDeviceErase,
  iosDeviceOpen,
  iosDevicesChange,
  iosDeviceShutdown,
  iosDevicesList,
  iosEnv,
  iosLogBatch,
  iosLogsClear,
  iosLogsSubscribe,
  iosLogsTail,
  iosStreamStart,
  iosStreamStop,
  iosUiAction,
  iosUiSnapshot,
} from '../contract'
import { createIosAppController, type IosCommandExec } from './app'
import { createIosEnv } from './env'
import { createIosLogHub } from './logs'
import { createSimctl } from './simctl'
import { createIosStreamProxy } from './stream'
import { createIosUiDriver } from './ui'
import { createXcodeBuildRunner } from './xcodebuild'

const configSchema = z.object({
  xcode_path: z.string().min(1).optional(),
  xcrun: z.string().min(1).optional(),
  xcodebuild: z.string().min(1).optional(),
  idb: z.string().min(1).optional(),
  axe: z.string().min(1).optional(),
})

export default definePlugin({
  name: 'ios-host',
  description: 'Manages Xcode iOS Simulators, live screen streaming, xcodebuild, semantic UI driving, app controls, and log streams',
  inject: { hub, hostHttp, auth },
  config: configSchema,
  apply(ctx, config) {
    const env = createIosEnv({
      xcodePath: config.xcode_path,
      xcrun: config.xcrun,
      xcodebuild: config.xcodebuild,
      idb: config.idb,
      axe: config.axe,
    })
    const simctl = createSimctl(env)
    const exec: IosCommandExec = {
      simctl: async (args, options) => {
        const result = await simctl.exec(args, options)
        return { stdout: result.stdout, stderr: result.stderr, code: result.code ?? 1 }
      },
      screenshot: (udid, format) => simctl.screenshot(udid, format),
      run: async (argv, options) => {
        const devDir = env.developerDir()
        const result = await runCommand(argv, {
          ...options,
          ...(devDir && { env: { DEVELOPER_DIR: devDir } }),
        })
        return { stdout: result.stdout, stderr: result.stderr, code: result.code ?? 1 }
      },
      uiDriver: async () => {
        const info = await env.inspect()
        const binary = info.uiDriver === 'idb' ? info.idb : info.uiDriver === 'axe' ? info.axe : undefined
        return { kind: info.uiDriver, ...(binary && { binary }) }
      },
      isMac: () => env.platform === 'darwin',
    }

    const logs = createIosLogHub({
      exec,
      onBatch: batch => ctx.hub.broadcast(iosLogBatch, batch),
    })
    const onMutation = (udid: string) => logs.markAction(udid)
    const apps = createIosAppController({ exec, onMutation })
    const ui = createIosUiDriver({ exec, onMutation })
    const builds = createXcodeBuildRunner({
      exec,
      apps,
      logs,
      onStatus: status => ctx.hub.broadcast(iosBuildChange, status),
    })
    const stream = createIosStreamProxy({
      hostHttp: ctx.hostHttp,
      tailscale: () => ctx.get(tailscale),
      simctl,
      controlHandler: async (udid, action) => {
        onMutation(udid)
        return ui.control(udid, action)
      },
    })

    const broadcastInventory = async () => {
      try {
        ctx.hub.broadcast(iosDevicesChange, await simctl.list())
      } catch {}
    }

    ctx.effect(() => ctx.hub.handle(iosEnv, ({ refresh }) => env.inspect({ refresh })))
    ctx.effect(() => ctx.hub.handle(iosDevicesList, () => simctl.list()))
    ctx.effect(() =>
      ctx.hub.handle(iosDeviceBoot, async ({ udid, openApp }) => {
        const booted = await simctl.boot(udid, openApp)
        await broadcastInventory()
        return booted
      }),
    )
    ctx.effect(() =>
      ctx.hub.handle(iosDeviceShutdown, async ({ udid }) => {
        await stream.stop(udid)
        const result = await simctl.shutdown(udid)
        await broadcastInventory()
        return result
      }),
    )
    ctx.effect(() =>
      ctx.hub.handle(iosDeviceErase, async ({ udid }) => {
        await stream.stop(udid)
        const result = await simctl.erase(udid)
        await broadcastInventory()
        return result
      }),
    )
    ctx.effect(() =>
      ctx.hub.handle(iosDeviceCreate, async ({ name, deviceType, runtime }) => {
        const created = await simctl.create(name, deviceType, runtime)
        await broadcastInventory()
        return created
      }),
    )
    ctx.effect(() => ctx.hub.handle(iosDeviceOpen, ({ udid }) => simctl.openSimulator(udid)))
    ctx.effect(() =>
      ctx.hub.handle(iosStreamStart, ({ udid, maxFps, format }, caller) =>
        stream.start(udid, caller.device, { maxFps, format }),
      ),
    )
    ctx.effect(() => ctx.hub.handle(iosStreamStop, ({ udid }) => stream.stop(udid)))
    ctx.effect(() =>
      ctx.hub.handle(iosControl, async ({ udid, action }) => {
        onMutation(udid)
        return stream.control(udid, action)
      }),
    )
    ctx.effect(() => ctx.hub.handle(iosBuildRun, input => builds.run(input)))
    ctx.effect(() => ctx.hub.handle(iosBuildStatus, ({ cwd }) => builds.status(cwd)))
    ctx.effect(() => ctx.hub.handle(iosUiSnapshot, ({ udid }) => ui.snapshot(udid)))
    ctx.effect(() => ctx.hub.handle(iosUiAction, input => ui.act(input)))
    ctx.effect(() => ctx.hub.handle(iosAppAction, input => apps.act(input)))
    ctx.effect(() => ctx.hub.handle(iosLogsTail, input => logs.tail(input)))
    ctx.effect(() => ctx.hub.handle(iosLogsClear, ({ udid }) => logs.clear(udid)))
    ctx.effect(() => ctx.hub.handle(iosLogsSubscribe, input => logs.subscribe(input)))
    ctx.effect(() => ctx.auth.onRevoke(device => stream.revokeDevice(device)))
    ctx.effect(() => () => {
      void stream.dispose()
      void logs.dispose()
    })
  },
})
