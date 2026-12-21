import { wire, wireHello } from '@sand/devices-contract'
import { settings } from '@sand/settings/contract'
import { kit } from '@sand/ui-kit/contract'
import { sig } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { mcpReconnect, mcpServers, mcpServersWire, type ServerState } from '../contract'

export default definePlugin({
  name: 'mcp-web',
  description: 'MCP servers settings page: each server from sand.toml, its address and whether it is connected',
  inject: { wire, kit },
  apply(ctx) {
    const servers = sig<ServerState[] | undefined>(undefined)
    let mounted = 0
    let loading = false

    const load = () => {
      if (loading || !ctx.wire.ready()) return
      loading = true
      void ctx.wire
        .call(mcpServers, {})
        .then(
          value => servers.set(value),
          () => servers.set(undefined),
        )
        .finally(() => {
          loading = false
        })
    }

    const ensure = () => {
      if (servers.get() === undefined) load()
    }

    ctx.on(wireHello, () => {
      if (mounted > 0) load()
      else servers.set(undefined)
    })
    ctx.effect(() => ctx.wire.on(mcpServersWire, value => servers.set(value)))
    ctx.watch(settings, found =>
      found?.page({
        id: 'mcp',
        label: 'MCP servers',
        icon: 'server',
        group: 'agents',
        order: 23,
        body: () =>
          import('./page').then(({ serversPage }) => () => {
            ensure()
            return serversPage(ctx.kit, servers, name => ctx.wire.call(mcpReconnect, { name }).catch(error => ctx.report(error)), () => {
              mounted++
              ensure()
              return () => {
                mounted--
              }
            })
          }),
      }),
    )
  },
})
