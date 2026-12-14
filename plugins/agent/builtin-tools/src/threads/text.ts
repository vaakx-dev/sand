import type { AgentSummary, AgentWaitResult } from '@sand/agents/contract'
import type { Compacted } from '@sand/compaction/contract'
import type { SendResult } from '@sand/engine/contract'
import { timestamp } from '@sand/util'

const WAIT_REPLY_LIMIT = 8_000

function dollars(value: number) {
  return `$${value.toFixed(2)}`
}

function stateOf({ status, paused, hold, limit }: AgentSummary) {
  return [status, paused && 'paused', hold && hold !== 'paused' && hold, limit?.reason].filter(Boolean).join(', ')
}

function placeOf({ computer, cwd, folders }: AgentSummary) {
  return [
    cwd && `in ${cwd}`,
    computer !== 'none' && `computer ${computer}`,
    folders.length && `folders ${folders.join(', ')}`,
  ]
    .filter(Boolean)
    .join(', ')
}

function spendOf({ spent, budget }: AgentSummary) {
  return budget === null ? `spent ${dollars(spent)}` : `spent ${dollars(spent)} of ${dollars(budget)}`
}

function agentLine(agent: AgentSummary) {
  return [
    `${agent.id} [${agent.role}] "${agent.name}": ${stateOf(agent)}`,
    placeOf(agent),
    spendOf(agent),
    `updated ${timestamp(agent.updated)}`,
  ]
    .filter(Boolean)
    .join('; ')
}

function agentCompactLine(agent: AgentSummary) {
  return `${agent.id} [${agent.role}] "${agent.name}": ${stateOf(agent)}; updated ${timestamp(agent.updated)}`
}

function agentsText(agents: AgentSummary[], total = agents.length, nextCursor?: string) {
  if (!agents.length) return 'No agents.'
  const lines = agents.map(agent => `- ${agentCompactLine(agent)}`)
  if (nextCursor) lines.push(`Showing ${agents.length} of ${total} agents. Next cursor: ${nextCursor}`)
  return lines.join('\n')
}

function capsOf(agent: AgentSummary) {
  return [
    agent.turnsPerHour !== null && `${agent.turnsPerHour} turns/hr`,
    agent.turnsPerDay !== null && `${agent.turnsPerDay} turns/day`,
    agent.tokensPerHour !== null && `${agent.tokensPerHour} tokens/hr`,
    agent.tokensPerDay !== null && `${agent.tokensPerDay} tokens/day`,
  ].filter(Boolean)
}

function agentDetailText(agent: AgentSummary) {
  const model = [agent.model ?? 'default', agent.effort && `effort ${agent.effort}`, agent.speed && `speed ${agent.speed}`]
    .filter(Boolean)
    .join(', ')
  const spend = agent.spentOwn !== agent.spent ? `${spendOf(agent)} (own ${dollars(agent.spentOwn)})` : spendOf(agent)
  const caps = capsOf(agent)
  return [
    `${agent.id} [${agent.role}] "${agent.name}": ${stateOf(agent)}`,
    agent.parent && `parent: ${agent.parent}`,
    agent.group && `group: ${agent.group}`,
    `model: ${model}`,
    `computer: ${agent.computer}`,
    agent.cwd && `cwd: ${agent.cwd}`,
    agent.folders.length && `folders: ${agent.folders.join(', ')}`,
    `spend: ${spend}`,
    caps.length && `caps: ${caps.join(', ')}`,
    agent.childCount > 0 && `children: ${agent.childCount} (${agent.activeChildren.length} active)`,
    `created: ${timestamp(agent.created)}`,
    `updated: ${timestamp(agent.updated)}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function sendText(agentId: string, sent: SendResult) {
  if (sent.disposition === 'started') return `Agent ${agentId} started turn ${sent.turn}.`
  return `Queued for agent ${agentId} (pending ${sent.pending}).`
}

function stopText(agentId: string, stopped: boolean) {
  return stopped ? `Stopped agent ${agentId}.` : `Agent ${agentId} had no running turn.`
}

function clippedReply(agentId: string, reply: string | undefined) {
  if (!reply || reply.length <= WAIT_REPLY_LIMIT) return reply
  const omitted = reply.length - WAIT_REPLY_LIMIT
  return `${reply.slice(0, WAIT_REPLY_LIMIT)}\n[… ${omitted} more chars omitted; read full reply with history_read({ thread: "${agentId}" })]`
}

function waitText({ agentId, status, waiting, reply, error }: AgentWaitResult) {
  const shown = clippedReply(agentId, reply)
  if (status === 'waiting') {
    const why = waiting ? ` (${waiting.kind})` : ''
    return `Agent ${agentId} is waiting${why}.${shown ? `\n\n${shown}` : ''}`
  }
  if (status === 'failed') return `Agent ${agentId} failed${error ? `: ${error}` : ''}.`
  if (status === 'working') return `Agent ${agentId} is still working.`
  return shown ? `Agent ${agentId} is ${status}.\n\n${shown}` : `Agent ${agentId} is ${status}.`
}

function waitResultsText(ids: readonly string[], results: ReadonlyMap<string, AgentWaitResult>) {
  const finished = ids.filter(id => results.has(id)).map(id => waitText(results.get(id)!))
  const pending = ids.filter(id => !results.has(id)).map(id => `Agent ${id} is still working.`)
  return [...finished, ...pending].join('\n\n')
}

function compactText({ before, after }: Compacted) {
  return `Compacted from ${before.toLocaleString('en')} to ${after.toLocaleString('en')} tokens.`
}

export { WAIT_REPLY_LIMIT, agentCompactLine, agentDetailText, agentLine, agentsText, compactText, sendText, stopText, waitResultsText, waitText }
