import { notificationText } from '@sand/chats/contract'
import type { ProjectAgent, ProjectAgentSummary } from '@sand/projects/contract'

const dollars = (value: number) => `$${value.toFixed(2)}`

const spendOf = ({ spent, budget }: ProjectAgentSummary) =>
  budget === undefined ? `spent ${dollars(spent)} this month, no limit` : `spent ${dollars(spent)} of ${dollars(budget)} this month`

const agentLine = (agent: ProjectAgent) =>
  `${agent.id} "${agent.name}"${agent.domain ? ` [${agent.domain}]` : ''}${agent.paused ? ' (paused)' : ''}`

const summaryLine = (team: ProjectAgentSummary) => {
  const state = [team.status, team.hold === 'paused' && 'paused', team.limit?.reason].filter(Boolean).join(', ')
  const domain = team.domain ? ` [${team.domain}]` : ''
  const workers = `${team.workers} worker${team.workers === 1 ? '' : 's'}`
  return `${team.id} "${team.name}"${domain}: ${state}; ${workers}; ${spendOf(team)}`
}

const teamsText = (teams: ProjectAgentSummary[]) => (teams.length ? teams.map(summaryLine).join('\n') : 'No Team Leads.')

const reportNotice = (team: ProjectAgent, summary: string, status: string, details?: string) =>
  notificationText({
    from: 'project',
    id: team.id,
    kind: 'report',
    label: `${team.name}: ${status}`,
    status,
    at: Date.now(),
    result: [summary, details].filter(Boolean).join('\n\n'),
  })

export { agentLine, reportNotice, summaryLine, teamsText }
