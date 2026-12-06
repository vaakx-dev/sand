import { mcpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { group, threadTools } from './tools'

export default definePlugin({
  name: 'threads-mcp',
  description: "Offers sand's unified agent tool along with history_read and chat_compact to internal agents and outside MCP clients",
  apply(ctx) {
    ctx.watch(mcpTools, found => found && joinDisposers(found.group(group), ...threadTools.map(tool => found.register(tool))))
  },
})
