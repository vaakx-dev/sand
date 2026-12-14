import { cli, sandConfig } from '@sand/config/contract'
import { peers } from '@sand/devices-contract'
import { helloReloadEpoch, hub } from '@sand/host-hub/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { constants, setPriority } from 'node:os'
import { hostApp, hostOptions, hostRestart, hostStop, reloadEpoch } from '../contract'
import { createHostApp } from './app'
import { handleReload } from './reload'
import { createReloadEpoch } from './reload-epoch'
import { restartHost } from './restart'
import { hostSettings } from './settings'
import { handleStop } from './stop'

function raiseHostPriority() {
  try {
    setPriority(0, constants.priority.PRIORITY_ABOVE_NORMAL)
  } catch {}
}

export default definePlugin({
  name: 'host-daemon',
  description: 'Reads the [host] settings, and stops or restarts the host when asked, going back to the previous build if the new one fails its own start check',
  inject: { cli, sandConfig },
  apply(ctx) {
    raiseHostPriority()
    const { home, exit } = ctx.cli
    const { port, name, watch, drainTimeout } = hostSettings(ctx.sandConfig)
    const main = Bun.main
    const epoch = createReloadEpoch(home)
    ctx.provide(hostOptions, { home, main, port, watch, drainTimeout, ...(name && { name }) })
    ctx.provide(hostApp, createHostApp(main))
    ctx.provide(reloadEpoch, epoch)

    ctx.on(hostStop, () => exit(0))
    ctx.watch(
      hub,
      found =>
        found &&
        joinDisposers(
          found.greet(helloReloadEpoch, () => epoch.current(), { fresh: true }),
          handleStop(found, () => ctx.emit(hostStop)),
          handleReload(found, { epoch, peers: () => ctx.get(peers), restart: () => ctx.emit(hostRestart) }),
        ),
    )
    ctx.on(hostRestart, () => exit(0, () => restartHost(home)))
    ctx.effect(() => {
      const stop = () => exit(0)
      process.on('SIGINT', stop)
      process.on('SIGTERM', stop)
      return () => {
        process.off('SIGINT', stop)
        process.off('SIGTERM', stop)
      }
    })
  },
})
