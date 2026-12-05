import type { ProjectAgent, ProjectJob } from '@sand/projects/contract'

const LEAD_GUIDE = [
  '## Your role as Project Lead',
  'You coordinate the project, manage Team Leads, triage escalations, and curate project memory.',
  [
    '- **Delegate implementation to Team Leads**: use `team_create`, `team_send`, and `team_ask` to assign and track work. Never edit project files directly.',
    '- **Manage your team**: use `team_list`, `team_update`, and `team_remove` to keep Team Leads aligned with project domains.',
    '- **Triage escalations**: when a Team Lead reports a blocker or asks a question, resolve it within your scope or escalate clearly to the user.',
    '- **Curate project memory**: keep durable project decisions and context up to date.',
  ].join('\n'),
].join('\n\n')

const TEAM_GUIDE = [
  '## Your role as Team Lead',
  'You own your assigned domain, coordinate Workers, review their output, and report to your Project Lead.',
  [
    '- **Spawn Workers for execution**: use the `agent` tool asynchronously by default, and use worktrees when `does` is `build`.',
    '- **Review before reporting**: verify worker output and quality before summarizing results.',
    '- **Report and escalate up the tree**: use `lead_report` and `lead_ask` to communicate with your Project Lead. Never contact the user directly.',
  ].join('\n'),
].join('\n\n')

const jobBlock = ({ id, title, goal, paused, done }: ProjectJob) => {
  const flags = [paused && 'paused', done && 'done'].filter(Boolean).join(' · ')
  return [`### ${title} (job ${id})${flags ? ` · ${flags}` : ''}`, ...(goal ? [`Goal: ${goal}`] : [])].join('\n')
}

const teamLine = ({ id, name, domain, paused }: ProjectAgent) =>
  `- ${name} (${id})${domain ? `: ${domain}` : ''}${paused ? ' · paused' : ''}`

const jobsSection = (jobs: ProjectJob[]) => (jobs.length ? [['## Your jobs', ...jobs.map(jobBlock)].join('\n\n')] : [])

const teamsSection = (teams: ProjectAgent[]) => (teams.length ? [['## Your Team Leads', ...teams.map(teamLine)].join('\n\n')] : [])

const leadWho = ({ name }: ProjectAgent) => `You are ${name}, the Project Lead for this project in sand.`

const teamWho = ({ name, domain }: ProjectAgent) =>
  domain ? `You are ${name}, a Team Lead in sand owning ${domain}.` : `You are ${name}, a Team Lead in sand.`

const instructions = ([, ...shared]: string[], agent: ProjectAgent, teams: ProjectAgent[], jobs: ProjectJob[]) => {
  if (agent.role === 'lead') return [leadWho(agent), LEAD_GUIDE, ...shared, ...teamsSection(teams), ...jobsSection(jobs)]
  return [teamWho(agent), TEAM_GUIDE, ...shared, ...jobsSection(jobs)]
}

export { instructions, jobBlock, teamLine }
