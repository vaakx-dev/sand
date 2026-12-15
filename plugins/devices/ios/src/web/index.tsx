import { wire } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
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
    const stream = createStreamController(ctx.wire)

    const pip = pipPlayer({ panel: ctx.panel, store, stream })

    ctx.effect(() => ctx.shell.mount('overlay', pip.view, 31))

    ctx.effect(() => stream.watchPip(() => store.selectedUdid.get(), () => store.pipOpen.get(), pip.setImageUrl))

    function render(subject: () => Subject) {
      const screen = simulatorCanvas({ store, stream })
      function DevicePanel() {
        useLayoutEffect(() => {
          const current = subject()
          void store.refreshDevices(current.device)
          void store.refreshEnv(current.device)
          void store.refreshBuild(current.cwd, current.device)
          const unmount = stream.mountPanel(screen.setImageUrl, store.selectedUdid.get(), current.device)
          return () => {
            unmount()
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
      return <DevicePanel />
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
