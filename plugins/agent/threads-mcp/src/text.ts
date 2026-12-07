import type { AgentSummary, AgentWaitResult } from '@sand/agents/contract'
import type { Compacted } from '@sand/compaction/contract'
import type { SendResult } from '@sand/engine/contract'
import { timestamp } from '@sand/util'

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

function agentsText(agents: AgentSummary[]) {
  if (!agents.length) return 'No agents.'
  return agents.map(agent => `- ${agentLine(agent)}`).join('\n')
}

function sendText(agentId: string, sent: SendResult) {
  if (sent.disposition === 'started') return `Agent ${agentId} started turn ${sent.turn}.`
  return `Queued for agent ${agentId} (pending ${sent.pending}).`
}

function stopText(agentId: string, stopped: boolean) {
  return stopped ? `Stopped agent ${agentId}.` : `Agent ${agentId} had no running turn.`
}

function waitText({ agentId, status, waiting, reply, error }: AgentWaitResult) {
  if (status === 'waiting') {
    const why = waiting ? ` (${waiting.kind})` : ''
    return `Agent ${agentId} is waiting${why}.${reply ? `\n\n${reply}` : ''}`
  }
  if (status === 'failed') return `Agent ${agentId} failed${error ? `: ${error}` : ''}.`
  if (status === 'working') return `Agent ${agentId} is still working.`
  return reply ? `Agent ${agentId} is ${status}.\n\n${reply}` : `Agent ${agentId} is ${status}.`
}

function waitResultsText(ids: readonly string[], results: ReadonlyMap<string, AgentWaitResult>) {
  const finished = ids.filter(id => results.has(id)).map(id => waitText(results.get(id)!))
  const pending = ids.filter(id => !results.has(id)).map(id => `Agent ${id} is still working.`)
  return [...finished, ...pending].join('\n\n')
}

function compactText({ before, after }: Compacted) {
  return `Compacted from ${before.toLocaleString('en')} to ${after.toLocaleString('en')} tokens.`
}

export { agentLine, agentsText, compactText, sendText, stopText, waitResultsText, waitText }
