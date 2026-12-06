import { addonsReady } from '@sand/features/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { mcpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { nameReadyAddons, offerAddonTools } from './addons'
import { offerPluginTools } from './tools'

export default definePlugin({
  name: 'plugins-mcp',
  description:
    'Offers the plugin and addon tools to its own threads and bots and to outside agents over MCP, naming the add-ons ready to install',
  apply(ctx) {
    ctx.watch(
      mcpTools,
      tools =>
        tools &&
        joinDisposers(
          offerPluginTools(tools),
          offerAddonTools(tools),
          ctx.watch(hostChannel, host => host && nameReadyAddons(tools, host.call(addonsReady, {}))),
        ),
    )
  },
})
