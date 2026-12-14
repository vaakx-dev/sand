import { reactView } from '@sand/device-screen/web'
import { wire } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { effect } from '@sand/reactive'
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
  description: 'Android side-panel tab with live H.264/HTTP device stream, direct touch/keyboard control, floating PiP mini-player, Logcat, and Device Tools',
  inject: { panel, wire, shell },
  apply(ctx) {
    const store = createAndroidStore(ctx, ctx.wire)
    const frameSinks = new Set<(frame: VideoFrame) => void>()
    const imageSinks = new Set<(url: string) => void>()
    let latestImageUrl: string | undefined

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
      onImageUrl: url => {
        latestImageUrl = url
        for (const sink of activeImageSinks()) sink(url)
      },
    })

    const pip = pipPlayer({ panel: ctx.panel, store, stream })

    const activeVideoSinks = () => {
      const sinks = [...frameSinks]
      if (store.pipOpen.get()) sinks.push(pip.drawFrame)
      return sinks
    }

    const activeImageSinks = () => {
      const sinks = [...imageSinks]
      if (store.pipOpen.get()) sinks.push(pip.setImageUrl)
      return sinks
    }

    const pipHost = reactView(pip.view)
    ctx.effect(() => ctx.shell.mount('overlay', pipHost, 30))

    let activePanelView = false

    const ensureStream = (serial: string | undefined, device?: string) => {
      if (!serial || (!activePanelView && !store.pipOpen.get())) {
        latestImageUrl = undefined
        if (stream.mode.get() !== 'idle') void stream.stop()
        return
      }
      if (stream.serial.get() !== serial || stream.mode.get() === 'idle' || stream.mode.get() === 'error') {
        latestImageUrl = undefined
        void stream.start(serial, device)
      }
    }

    ctx.effect(() =>
      effect(() => {
        const serial = store.selectedSerial.get()
        const pipOn = store.pipOpen.get()
        if (pipOn && latestImageUrl) pip.setImageUrl(latestImageUrl)
        if (pipOn || activePanelView) ensureStream(serial)
        else if (stream.mode.get() !== 'idle') {
          latestImageUrl = undefined
          void stream.stop()
        }
      }),
    )

    ctx.effect(() => () => stream.dispose())

    const render = (subject: () => Subject) => {
      const screen = deviceCanvas({ store, stream })
      function DevicePanel() {
        useLayoutEffect(() => {
          activePanelView = true
          frameSinks.add(screen.drawFrame)
          imageSinks.add(screen.setImageUrl)
          if (latestImageUrl) screen.setImageUrl(latestImageUrl)
          const current = subject()
          void store.refreshDevices(current.device)
          void store.refreshBuild(current.cwd, current.device)
          ensureStream(store.selectedSerial.get(), current.device)
          return () => {
            activePanelView = false
            frameSinks.delete(screen.drawFrame)
            imageSinks.delete(screen.setImageUrl)
            if (!store.pipOpen.get()) void stream.stop()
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
      return reactView(<DevicePanel />)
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
