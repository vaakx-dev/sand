import { mcpTools } from '@sand/mcp-server/contract'
import { definePlugin } from 'drydock'
import { offerFolderTools } from './tools'

export default definePlugin({
  name: 'projects-mcp',
  description: "Offers sand's unified folder tool to internal agents and outside MCP clients",
  apply(ctx) {
    ctx.watch(mcpTools, found => found && offerFolderTools(found))
  },
})
