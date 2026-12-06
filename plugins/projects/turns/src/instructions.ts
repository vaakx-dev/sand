import type { ProjectAgent, ProjectJob } from '@sand/projects/contract'
import { replaceIntro } from '@sand/prompt/contract'

function jobBlock({ id, title, goal, paused, done }: ProjectJob): string {
  const flags = [paused && 'paused', done && 'done'].filter(Boolean).join(' · ')
  return [`### ${title} (job ${id})${flags ? ` · ${flags}` : ''}`, ...(goal ? [`Goal: ${goal}`] : [])].join('\n')
}

function teamLine({ id, name, domain, paused }: ProjectAgent): string {
  return `- ${name} (${id})${domain ? `: ${domain}` : ''}${paused ? ' · paused' : ''}`
}

function jobsSection(jobs: ProjectJob[]): string[] {
  return jobs.length ? [['## Your jobs', ...jobs.map(jobBlock)].join('\n\n')] : []
}

function teamsSection(teams: ProjectAgent[]): string[] {
  return teams.length ? [['## Your Team Leads', ...teams.map(teamLine)].join('\n\n')] : []
}

function instructions(parts: string[], agent: ProjectAgent, teams: ProjectAgent[], jobs: ProjectJob[]): string[] {
  const intro = replaceIntro(parts, 'project', { name: agent.name })
  const teamList = agent.role === 'lead' ? teamsSection(teams) : []
  return [...intro, ...teamList, ...jobsSection(jobs)]
}

export { instructions, jobBlock, teamLine }
