import { mcpTools } from '@sand/mcp-server/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { createThreadTools, group } from './tools'

export default definePlugin({
  name: 'threads-mcp',
  description: "Offers sand's unified agent tool along with history_read and chat_compact to internal agents and outside MCP clients",
  apply(ctx) {
    const tools = createThreadTools(() => ctx.get(orchestrator))
    ctx.watch(mcpTools, found => found && joinDisposers(found.group(group), ...tools.map(tool => found.register(tool))))
  },
})
