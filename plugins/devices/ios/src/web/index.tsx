import { reactView } from '@sand/device-screen/web'
import { wire } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { effect } from '@sand/reactive'
import { useLayoutEffect } from 'react'
import { definePlugin } from 'drydock'
import { simulatorCanvas } from './canvas'
import { ToolsDrawer } from './drawer'
import { pipPlayer } from './pip'
import { createIosStore } from './store'
import { createStreamController } from './stream'
import { hardwareBar, topToolbar } from './toolbar'

const TAB_ID = 'ios'

export default definePlugin({
  name: 'ios-web',
  description: 'iOS Simulator side-panel tab with live WebSocket/HTTP stream, direct input, floating PiP mini-player, Logs, and Device Tools',
  inject: { panel, wire, shell },
  apply(ctx) {
    const store = createIosStore(ctx, ctx.wire)
    const imageSinks = new Set<(url: string) => void>()
    let latestImageUrl: string | undefined

    const stream = createStreamController(ctx.wire, {
      onImageUrl: url => {
        latestImageUrl = url
        for (const sink of activeImageSinks()) sink(url)
      },
    })

    const pip = pipPlayer({ panel: ctx.panel, store, stream })

    function activeImageSinks() {
      const sinks = [...imageSinks]
      if (store.pipOpen.get()) sinks.push(pip.setImageUrl)
      return sinks
    }

    const pipHost = reactView(pip.view)
    ctx.effect(() => ctx.shell.mount('overlay', pipHost, 31))

    let activePanelView = false

    function ensureStream(udid: string | undefined, device?: string) {
      if (!udid || (!activePanelView && !store.pipOpen.get())) {
        latestImageUrl = undefined
        if (stream.mode.get() !== 'idle') void stream.stop()
        return
      }
      if (stream.udid.get() !== udid || stream.mode.get() === 'idle' || stream.mode.get() === 'error') {
        latestImageUrl = undefined
        void stream.start(udid, device)
      }
    }

    ctx.effect(() =>
      effect(() => {
        const udid = store.selectedUdid.get()
        const pipOn = store.pipOpen.get()
        if (pipOn && latestImageUrl) pip.setImageUrl(latestImageUrl)
        if (pipOn || activePanelView) ensureStream(udid)
        else if (stream.mode.get() !== 'idle') {
          latestImageUrl = undefined
          void stream.stop()
        }
      }),
    )

    ctx.effect(() => () => stream.dispose())

    function render(subject: () => Subject) {
      const screen = simulatorCanvas({ store, stream })
      function DevicePanel() {
        useLayoutEffect(() => {
          activePanelView = true
          imageSinks.add(screen.setImageUrl)
          if (latestImageUrl) screen.setImageUrl(latestImageUrl)
          const current = subject()
          void store.refreshDevices(current.device)
          void store.refreshEnv(current.device)
          void store.refreshBuild(current.cwd, current.device)
          ensureStream(store.selectedUdid.get(), current.device)
          return () => {
            activePanelView = false
            imageSinks.delete(screen.setImageUrl)
            if (!store.pipOpen.get()) void stream.stop()
            if (store.drawerTab.get() === 'logs') void store.setLogSubscription(store.selectedUdid.get(), false)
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
        label: 'iOS',
        icon: 'smartphone',
        order: 46,
        shows: subject => store.hasActiveSimulators() || store.isIosWorkspace(subject.cwd, subject.device),
        render,
      }),
    )
  },
})
