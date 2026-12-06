import {
  agentChangeWire,
  agentRemoveWire,
  agentsChangeWire,
  helloAgents,
  type AgentSummary,
} from '@sand/agents/contract'
import { wireHello } from '@sand/devices-contract'
import { joinDisposers } from '@sand/util'
import type { ShareContext } from './context'

function agentsStore(ctx: ShareContext, onChange: () => void) {
  let list: AgentSummary[] = []

  const replace = (next: AgentSummary[]) => {
    list = next
    onChange()
  }

  const keep = (agent: AgentSummary) => {
    list = [...list.filter(other => other.id !== agent.id), agent]
    onChange()
  }

  const drop = (id: string) => {
    const next = list.filter(other => other.id !== id)
    if (next.length === list.length) return
    list = next
    onChange()
  }

  const greeted = () => replace(ctx.wire.hello(helloAgents) ?? [])

  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() =>
    joinDisposers(
      ctx.wire.on(agentsChangeWire, replace),
      ctx.wire.on(agentChangeWire, keep),
      ctx.wire.on(agentRemoveWire, drop),
    ),
  )

  return {
    list: () => list,
  }
}

type AgentsStore = ReturnType<typeof agentsStore>

export { agentsStore, type AgentsStore }
