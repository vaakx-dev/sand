import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import {
  agentChange,
  agentChangeWire,
  agentChildren,
  agentCreate,
  agentDelete,
  agentDetails,
  agentGet,
  agentList,
  agentRemove,
  agentRemoveWire,
  type Agents,
  agentSend,
  agentStop,
  agentUpdate,
  agentWait,
  helloAgents,
} from './contract'

function serveAgents(ctx: Context, service: Agents) {
  return ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.hello(helloAgents, () => service.list({ overview: true })),
      found.handle(agentList, filter => service.list(filter)),
      found.handle(agentGet, ({ agentId }) => service.get(agentId)),
      found.handle(agentCreate, input => service.create(input)),
      found.handle(agentUpdate, ({ agentId, patch }) => service.update(agentId, patch)),
      found.handle(agentDelete, ({ agentId }) => service.remove(agentId)),
      found.handle(agentSend, ({ agentId, prompt, origin, ...options }, caller) =>
        service.send(agentId, prompt, { ...options, from: caller.actor?.id, origin: caller.kind === 'agent' ? 'mcp' : origin }),
      ),
      found.handle(agentStop, ({ agentId, turn }) => service.stop(agentId, turn)),
      found.handle(agentWait, ({ agentId, turn, until, timeoutMs }) => service.wait(agentId, { turn, until, timeoutMs })),
      found.handle(agentChildren, ({ agentId, role, cursor, limit = 50 }) => service.children(agentId, role, { cursor, limit })),
      found.handle(agentDetails, ({ agentId }) => service.details(agentId)),
      ctx.on(agentChange, agent => found.broadcast(agentChangeWire, agent)),
      ctx.on(agentRemove, id => found.broadcast(agentRemoveWire, id)),
    )
  })
}

export { serveAgents }
