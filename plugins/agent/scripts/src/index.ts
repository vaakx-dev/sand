import { toolContent } from '@sand/engine/contract'
import { logins } from '@sand/logins/contract'
import { server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { definePlugin } from 'drydock'
import { helloScripts, scriptUpdateWire } from './contract'
import { createRuns } from './runs'
import { scriptTool } from './tool'

export default definePlugin({
  name: 'scripts',
  description: 'The script tool: one program makes many tool calls',
  inject: { tools },
  apply(ctx) {
    const runs = createRuns(update => ctx.get(server)?.broadcast(scriptUpdateWire, update))
    const tool = scriptTool({
      tools: ctx.tools,
      runs,
      content: (content, conversation) => ctx.waterfall(toolContent, content, conversation),
      logins: () => ctx.get(logins),
    })
    ctx.effect(() => ctx.tools.register(tool))
    ctx.watch(server, found => found?.hello(helloScripts, runs.list))
  },
})
