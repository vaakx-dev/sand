import { server as serverService } from '@sand/server/contract'
import { definePlugin } from 'drydock'
import { computers, computersChange, computersChangeWire } from './contract'
import { createRegistry } from './registry'

export default definePlugin({
  name: 'computers',
  description: 'The registry of computers the agent can see and use',
  apply(ctx) {
    const registry = createRegistry(() => ctx.emit(computersChange))
    ctx.provide(computers, registry)
    ctx.watch(serverService, server =>
      server
        ? ctx.on(computersChange, () => server.broadcast(computersChangeWire, registry.list()))
        : undefined,
    )
  },
})
