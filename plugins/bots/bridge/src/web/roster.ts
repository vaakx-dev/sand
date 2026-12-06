import {
  agentChangeWire,
  agentRemoveWire,
  agentsChangeWire,
  helloAgents,
  type AgentSummary,
} from '@sand/agents/contract'
import { botRoster, type BotRoster, type BotSummary } from '@sand/bots/contract'
import { wireHello } from '@sand/devices-contract'
import { joinDisposers } from '@sand/util'
import { sig } from '@vaakx-dev/vrui'
import { botSubagentWire, botSubagents } from '../contract'
import type { BridgeWeb } from './context'

interface RosterAgent {
  id: string
  name: string
  color: string
  role: 'bot' | 'project'
  group?: string
  jobs?: { title: string }[]
}

function isMentionable(agent: AgentSummary): agent is AgentSummary & { role: 'bot' | 'project' } {
  return agent.role === 'bot' || agent.role === 'project'
}

function fromAgent(agent: AgentSummary & { role: 'bot' | 'project' }): RosterAgent {
  return {
    id: agent.id,
    name: agent.name,
    color: agent.color,
    role: agent.role,
    ...(agent.group && { group: agent.group }),
  }
}

function fromBot(bot: BotSummary): RosterAgent {
  return {
    id: bot.id,
    name: bot.name,
    color: bot.color,
    role: 'bot',
    jobs: bot.jobs,
  }
}

function createRoster(ctx: BridgeWeb) {
  const bots = sig<BotRoster | undefined>(undefined)
  const agents = sig<AgentSummary[] | undefined>(undefined)
  const starters = sig<Record<string, string>>({})
  let needed = false
  let loaded = false
  let stale = false
  let loading = false

  ctx.watch(botRoster, found => bots.set(found))

  const greeted = () => {
    const found = ctx.wire.hello(helloAgents)
    if (found) agents.set(found)
  }
  const keepAgent = (agent: AgentSummary) =>
    agents.update(list => (list ? [...list.filter(other => other.id !== agent.id), agent] : [agent]))
  const dropAgent = (id: string) => agents.update(list => list?.filter(other => other.id !== id))

  const load = () => {
    if (loading || !ctx.wire.ready()) return
    loading = true
    void ctx.wire
      .call(botSubagents, {})
      .then(
        started => {
          loaded = true
          stale = false
          starters.set(started)
        },
        error => ctx.report(error),
      )
      .finally(() => {
        loading = false
      })
  }

  ctx.on(wireHello, () => {
    greeted()
    if (loaded) stale = true
    else if (needed) load()
  })
  if (ctx.wire.ready()) greeted()

  ctx.effect(() =>
    joinDisposers(
      ctx.wire.on(agentsChangeWire, next => agents.set(next)),
      ctx.wire.on(agentChangeWire, keepAgent),
      ctx.wire.on(agentRemoveWire, dropAgent),
      ctx.wire.on(botSubagentWire, ([subagent, bot]) => starters.update(current => ({ ...current, [subagent]: bot }))),
    ),
  )

  return {
    list: (): RosterAgent[] => {
      const synced = agents.get()
      if (synced) return synced.filter(isMentionable).map(fromAgent)
      return (bots.get()?.list() ?? []).map(fromBot)
    },
    find: (id: string): RosterAgent | undefined => {
      const synced = agents.get()?.find(agent => agent.id === id)
      if (synced && isMentionable(synced)) return fromAgent(synced)
      const fallback = bots.get()?.find(id)
      return fallback && fromBot(fallback)
    },
    starterOf: (subagent: string) => {
      needed = true
      const found = starters.get()[subagent]
      if (!loaded || (stale && found === undefined)) load()
      return found
    },
  }
}

type Roster = ReturnType<typeof createRoster>

export { createRoster, type Roster, type RosterAgent }
