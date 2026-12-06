import { mcpTools } from '@sand/mcp-server/contract'
import { definePlugin } from 'drydock'
import { offerScheduleTools } from './tools'

export default definePlugin({
  name: 'agent-schedule-tools',
  description: 'Offers the unified schedule tool to outside agents over MCP',
  apply(ctx) {
    ctx.watch(mcpTools, found => found && offerScheduleTools(found))
  },
})
