import { addonsReady } from '@sand/features/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { mcpTools } from '@sand/mcp-server/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { offerModelTools } from './models/tools'
import { nameReadyAddons, offerAddonTools } from './plugins/addons'
import { offerPluginTools } from './plugins/tools'
import { offerFolderTools } from './projects/tools'
import { createThreadTools, group as threadsGroup } from './threads/tools'

export default definePlugin({
  name: 'builtin-tools',
  description: "Offers sand's built-in thread, folder, model, plugin and addon tools to internal agents and outside MCP clients",
  apply(ctx) {
    const threadTools = createThreadTools(() => ctx.get(orchestrator))
    ctx.watch(
      mcpTools,
      tools =>
        tools &&
        joinDisposers(
          tools.group(threadsGroup),
          ...threadTools.map(tool => tools.register(tool)),
          offerFolderTools(tools),
          offerModelTools(tools),
          offerPluginTools(tools),
          offerAddonTools(tools),
          ctx.watch(hostChannel, host => host && nameReadyAddons(tools, host.call(addonsReady, {}))),
        ),
    )
  },
})
