import { toolViews, transcript } from '@sand/transcript/contract'
import { wire, wireHello } from '@sand/devices-contract'
import { settings } from '@sand/settings/contract'
import { kit } from '@sand/ui-kit/contract'
import { sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { toolsChangeWire, toolsChoose, toolsGroups, type GroupState, type ToolLoad } from '../contract'
import { foundRenderer } from './found'
import { toolItems } from './items'

export default definePlugin({
  name: 'tools-web',
  description: 'Tools settings page: choose per group whether tools always load, load on demand or stay off. Shows find_tools calls in the chat.',
  inject: { wire, kit },
  apply(ctx) {
    const groups = sig<GroupState[] | undefined>(undefined)
    let mounted = 0
    let loading = false

    const load = () => {
      if (loading || !ctx.wire.ready()) return
      loading = true
      void ctx.wire
        .call(toolsGroups, {})
        .then(
          value => groups.set(value),
          () => groups.set(undefined),
        )
        .finally(() => {
          loading = false
        })
    }

    const ensure = () => {
      if (groups.get() === undefined) load()
    }

    const choose = (group: string, load: ToolLoad) =>
      void ctx.wire.call(toolsChoose, { group, load }).then(value => groups.set(value), () => {})

    ctx.on(wireHello, () => {
      if (mounted > 0) load()
      else groups.set(undefined)
    })
    ctx.effect(() => ctx.wire.on(toolsChangeWire, value => groups.set(value)))
    ctx.watch(settings, found =>
      found?.page({
        id: 'tools',
        label: 'Tools',
        icon: 'wrench',
        group: 'agents',
        order: 22,
        items: toolItems,
        body: () =>
          import('./page').then(({ toolsPage }) => () => {
            ensure()
            return toolsPage(ctx.kit, groups, choose, () => {
              mounted++
              ensure()
              return () => {
                mounted--
              }
            })
          }),
      }),
    )
    ctx.watch(toolViews, views => views && ctx.watch(transcript, found => found?.tool('find_tools', foundRenderer(ctx.kit, views))))
  },
})
