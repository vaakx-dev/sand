import type { Server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { toolsChange, toolsChangeWire, toolsChoose, toolsGroups, type Tools } from './contract'

const changesOnce = (server: Server, tools: Tools) => {
  let queued: Timer | undefined
  const send = () => {
    queued = undefined
    server.broadcast(toolsChangeWire, tools.groups())
  }
  return {
    changed: () => void (queued ??= setTimeout(send, 0)),
    stop: () => clearTimeout(queued),
  }
}

export const serveTools = (ctx: Context, server: Server, tools: Tools) => {
  const changes = changesOnce(server, tools)
  return joinDisposers(
    server.handle(toolsGroups, () => tools.groups()),
    server.handle(toolsChoose, async ({ group, load }) => {
      await tools.choose(group, load)
      return tools.groups()
    }),
    ctx.on(toolsChange, changes.changed),
    changes.stop,
  )
}
