import { toolContent } from '@sand/engine/contract'
import { logins } from '@sand/logins/contract'
import { type OpenedSession, type Server, server, sessionOpened } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { scriptUpdate, scriptUpdateWire } from './contract'
import { createRuns } from './runs'
import { scriptTool } from './tool'

export default definePlugin({
  name: 'scripts',
  description: 'The script tool: one program makes many tool calls',
  inject: { tools },
  apply(ctx) {
    const runs = createRuns(update => ctx.emit(scriptUpdate, update))
    const tool = scriptTool({
      tools: ctx.tools,
      runs,
      content: (content, conversation) => ctx.waterfall(toolContent, content, conversation),
      logins: () => ctx.get(logins),
    })
    ctx.effect(() => ctx.tools.register(tool))
    ctx.watch(server, found =>
      found
        ? joinDisposers(
            ctx.on(sessionOpened, (opened: OpenedSession & { send?: Server['broadcast'] }, session) => {
              for (const { calls, ...head } of runs.list(session.id)) opened.send?.(scriptUpdateWire, { head, calls })
              return opened
            }),
            ctx.on(scriptUpdate, update => {
              const change = { ...scriptUpdateWire, watching: update.head.thread }
              found.broadcast(change, update)
            }),
          )
        : undefined,
    )
  },
})
