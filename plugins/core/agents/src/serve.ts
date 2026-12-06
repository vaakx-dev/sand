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
  agentsChangeWire,
  helloAgents,
} from './contract'

function serveAgents(ctx: Context, service: Agents) {
  return ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.hello(helloAgents, () => service.list()),
      found.handle(agentList, filter => service.list(filter)),
      found.handle(agentGet, ({ agentId }) => service.get(agentId)),
      found.handle(agentCreate, input => service.create(input)),
      found.handle(agentUpdate, ({ agentId, patch }) => service.update(agentId, patch)),
      found.handle(agentDelete, ({ agentId }) => service.remove(agentId)),
      found.handle(agentSend, ({ agentId, prompt, label, fresh, clientRequestId }, caller) =>
        service.send(agentId, prompt, { label, fresh, clientRequestId, from: caller.actor?.id }),
      ),
      found.handle(agentStop, ({ agentId, turn }) => service.stop(agentId, turn)),
      found.handle(agentWait, ({ agentId, turn, until }) => service.wait(agentId, { turn, until })),
      found.handle(agentChildren, ({ agentId, role }) => service.children(agentId, role)),
      found.handle(agentDetails, ({ agentId }) => service.details(agentId)),
      ctx.on(agentChange, agent => {
        found.broadcast(agentChangeWire, agent)
        found.broadcast(agentsChangeWire, service.list())
      }),
      ctx.on(agentRemove, id => {
        found.broadcast(agentRemoveWire, id)
        found.broadcast(agentsChangeWire, service.list())
      }),
    )
  })
}

export { serveAgents }
