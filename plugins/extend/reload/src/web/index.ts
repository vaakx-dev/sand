import { composer } from '@sand/composer/contract'
import { wire } from '@sand/devices-contract'
import { hostReload } from '@sand/host-daemon/contract'
import { toastsOf } from '@sand/toasts/contract'
import { shell } from '@sand/ui-shell/contract'
import { definePlugin } from 'drydock'
import { reloadFinished } from './finished'

export default definePlugin({
  name: 'reload-button',
  description: 'Sidebar foot button and /reload command that hard-restart sand across connected PCs and reload connected devices',
  inject: { wire },
  apply(ctx) {
    const reload = async () => {
      const finished = reloadFinished(ctx, ctx.wire, undefined)
      await ctx.wire.call(hostReload, { peers: true })
      await finished
    }
    const press = () => void toastsOf(ctx).attempt('Couldn’t reload sand', reload)
    ctx.watch(shell, found => found?.nav({ id: 'reload', label: 'Reload sand', icon: 'reload', order: 200, place: 'foot-end', run: press }))
    ctx.watch(composer, found => found?.command({ name: 'reload', description: 'Restart sand and reload connected devices', run: reload }))
  },
})
