import { wire } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { useLayoutEffect } from 'react'
import { definePlugin } from 'drydock'
import { deviceCanvas } from './canvas'
import { ToolsDrawer } from './drawer'
import { pipPlayer } from './pip'
import { createAndroidStore } from './store'
import { createStreamController } from './stream'
import { hardwareBar, topToolbar } from './toolbar'

const TAB_ID = 'android'

export default definePlugin({
  name: 'android-web',
  description:
    'Android side-panel tab with live H.264/HTTP device stream, direct touch/keyboard control, floating PiP mini-player, Logcat, and Device Tools',
  inject: { panel, wire, shell },
  apply(ctx) {
    const store = createAndroidStore(ctx, ctx.wire)
    const frameSinks = new Set<(frame: VideoFrame) => void>()

    const stream = createStreamController(ctx.wire, {
      onVideoFrame: frame => {
        const sinks = activeVideoSinks()
        if (!sinks.length) {
          frame.close()
          return
        }
        for (let i = 0; i < sinks.length; i++) {
          const target = sinks[i]!
          target(i + 1 < sinks.length ? frame.clone() : frame)
        }
      },
    })

    const pip = pipPlayer({ panel: ctx.panel, store, stream })

    const activeVideoSinks = () => {
      const sinks = [...frameSinks]
      if (store.pipOpen.get()) sinks.push(pip.drawFrame)
      return sinks
    }

    ctx.effect(() => ctx.shell.mount('overlay', pip.view, 30))

    ctx.effect(() => stream.watchPip(() => store.selectedSerial.get(), () => store.pipOpen.get(), pip.setImageUrl))

    const render = (subject: () => Subject) => {
      const screen = deviceCanvas({ store, stream })
      function DevicePanel() {
        useLayoutEffect(() => {
          frameSinks.add(screen.drawFrame)
          const current = subject()
          void store.refreshDevices(current.device)
          void store.refreshBuild(current.cwd, current.device)
          const unmount = stream.mountPanel(screen.setImageUrl, store.selectedSerial.get(), current.device)
          return () => {
            unmount()
            frameSinks.delete(screen.drawFrame)
            if (store.drawerTab.get() === 'logcat') void store.setLogSubscription(store.selectedSerial.get(), false)
          }
        }, [])
        return (
          <div className="flex h-full min-h-0 flex-col overflow-hidden">
            {topToolbar({ store, stream, cwd: () => subject().cwd })}
            <div className="flex min-h-0 flex-1 flex-col p-2 pb-1">{screen.view}</div>
            {hardwareBar(stream, store)}
            <ToolsDrawer store={store} />
          </div>
        )
      }
      return <DevicePanel />
    }

    ctx.effect(() =>
      ctx.panel.tab({
        id: TAB_ID,
        label: 'Android',
        icon: 'smartphone',
        order: 45,
        shows: subject => store.hasActiveDevices() || store.isAndroidWorkspace(subject.cwd, subject.device),
        render,
      }),
    )
  },
})
