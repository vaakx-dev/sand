import type { Conversation } from '@sand/engine/contract'
import { askTextLimit, type ProjectAsks } from '@sand/project-asks/contract'
import type { ProjectAgent, ProjectAgents } from '@sand/projects/contract'
import type { Tool, ToolGroup, Tools } from '@sand/tools/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { joinDisposers, uuid } from '@sand/util'
import { z } from 'zod'
import { agentLine, reportNotice, teamsText } from './text'

interface ProjectToolsDeps {
  agents: ProjectAgents
  asks: ProjectAsks
  turns: Turns
}

const group: ToolGroup = {
  name: 'projects',
  label: 'Projects',
  summary: 'Coordinate Team Leads, report to the Project Lead, and reply to project asks',
  load: 'always',
}

const capsInput = z
  .object({
    turnsPerHour: z.number().int().positive().nullable().optional(),
    turnsPerDay: z.number().int().positive().nullable().optional(),
    tokensPerHour: z.number().int().positive().nullable().optional(),
    tokensPerDay: z.number().int().positive().nullable().optional(),
  })
  .optional()

const createInput = z.object({
  name: z.string().trim().min(1).max(60).describe('Team Lead name'),
  domain: z.string().trim().max(200).optional().describe('Area of the project this Team Lead owns'),
  budget: z.number().nonnegative().optional().describe('Monthly API spend limit in USD'),
  caps: capsInput,
})

const updateInput = z.object({
  team: z.string().min(1).describe('Team Lead id'),
  name: z.string().trim().min(1).max(60).optional(),
  domain: z.string().trim().max(200).optional(),
  paused: z.boolean().optional(),
  budget: z.number().nonnegative().nullable().optional(),
  caps: capsInput,
})

const removeInput = z.object({
  team: z.string().min(1).describe('Team Lead id'),
})

const listInput = z.object({})

const sendInput = z.object({
  team: z.string().min(1).describe('Team Lead id'),
  prompt: z.string().trim().min(1).describe('Task or message for the Team Lead'),
})

const teamAskInput = z.object({
  team: z.string().min(1).describe('Team Lead id'),
  question: z.string().trim().min(1).max(askTextLimit).describe('Question for the Team Lead'),
  context: z.string().trim().max(askTextLimit).optional().describe('Context needed to answer'),
})

const reportInput = z.object({
  summary: z.string().trim().min(1).max(askTextLimit).describe('Concise status update or escalation'),
  status: z.enum(['progress', 'done', 'blocked']).default('progress'),
  details: z.string().trim().max(askTextLimit).optional().describe('Additional findings or next steps'),
})

const leadAskInput = z.object({
  question: z.string().trim().min(1).max(askTextLimit).describe('Question for your Project Lead'),
  context: z.string().trim().max(askTextLimit).optional().describe('Context needed to answer'),
})

const replyInput = z.object({
  ask: z.string().min(1).describe('Ask id to answer'),
  answer: z.string().trim().min(1).max(askTextLimit),
})

const offerProjectTools = (tools: Tools, { agents, asks, turns }: ProjectToolsDeps) => {
  const agentOf = (conversation: Conversation) => (conversation.owner === 'project' ? agents.get(conversation.id) : undefined)

  const isLead = (conversation: Conversation) => agentOf(conversation)?.role === 'lead'
  const isTeam = (conversation: Conversation) => agentOf(conversation)?.role === 'team'
  const isProjectAgent = (conversation: Conversation) => agentOf(conversation) !== undefined

  const requireLead = (conversation: Conversation): ProjectAgent => {
    const agent = agentOf(conversation)
    if (!agent || agent.role !== 'lead') throw new Error('Only a Project Lead can use this tool')
    return agent
  }

  const requireTeam = (conversation: Conversation): ProjectAgent => {
    const agent = agentOf(conversation)
    if (!agent || agent.role !== 'team') throw new Error('Only a Team Lead can use this tool')
    return agent
  }

  const requireOwnedTeam = (lead: ProjectAgent, teamId: string): ProjectAgent => {
    const team = agents.get(teamId)
    if (!team || team.role !== 'team' || team.projectId !== lead.projectId) throw new Error(`No Team Lead ${teamId} in this project`)
    return team
  }

  const leadOfTeam = (team: ProjectAgent): ProjectAgent => {
    const lead = team.parentId ? agents.get(team.parentId) : agents.leadOf(team.projectId)
    if (!lead) throw new Error('No Project Lead found for this team')
    return lead
  }

  const registered: Tool[] = [
    {
      name: 'team_create',
      description: 'Create a new Team Lead for a domain in this project',
      input: createInput,
      group: group.name,
      always: ['project'],
      effect: 'write',
      active: isLead,
      run({ name, domain, budget, caps }, { conversation }) {
        const lead = requireLead(conversation)
        const team = agents.createTeam({ projectId: lead.projectId, name, domain, budget, caps })
        return `Created Team Lead ${agentLine(team)}.`
      },
    } satisfies Tool<typeof createInput>,
    {
      name: 'team_update',
      description: 'Update a Team Lead in this project: rename, change domain, pause/unpause, or adjust limits',
      input: updateInput,
      group: group.name,
      always: ['project'],
      effect: 'write',
      active: isLead,
      run({ team, ...patch }, { conversation }) {
        const lead = requireLead(conversation)
        requireOwnedTeam(lead, team)
        const updated = agents.update(team, patch)
        return `Updated Team Lead ${agentLine(updated)}.`
      },
    } satisfies Tool<typeof updateInput>,
    {
      name: 'team_remove',
      description: 'Remove a Team Lead from this project',
      input: removeInput,
      group: group.name,
      always: ['project'],
      effect: 'delete',
      active: isLead,
      run({ team }, { conversation }) {
        const lead = requireLead(conversation)
        const target = requireOwnedTeam(lead, team)
        agents.remove(target.id)
        return `Removed Team Lead ${agentLine(target)}.`
      },
    } satisfies Tool<typeof removeInput>,
    {
      name: 'team_list',
      description: 'List all Team Leads in this project with their domain, status, workers, and spend',
      input: listInput,
      group: group.name,
      always: ['project'],
      effect: 'read',
      active: isLead,
      run(_input, { conversation }) {
        const lead = requireLead(conversation)
        return teamsText(agents.summaries(lead.projectId).filter(item => item.role === 'team'))
      },
    } satisfies Tool<typeof listInput>,
    {
      name: 'team_send',
      description: 'Send a task or message to a Team Lead in this project',
      input: sendInput,
      group: group.name,
      always: ['project'],
      effect: 'send',
      active: isLead,
      async run({ team, prompt }, { conversation }) {
        const lead = requireLead(conversation)
        const target = requireOwnedTeam(lead, team)
        const problem = agents.canMessage(lead.id, target.id)
        if (problem) throw new Error(problem)
        const sent = await turns.send(agents.sessionOf(target.id), {
          prompt,
          origin: 'project',
          priority: 'lead',
          label: `${lead.name} sent task`,
          clientRequestId: `team_send:${uuid()}`,
        })
        return `Sent to ${target.name} (${sent.disposition}).`
      },
    } satisfies Tool<typeof sendInput>,
    {
      name: 'team_ask',
      description: 'Ask a Team Lead a question and receive the answer via project_reply',
      input: teamAskInput,
      group: group.name,
      always: ['project'],
      effect: 'send',
      active: isLead,
      async run({ team, question, context }, { conversation }) {
        const lead = requireLead(conversation)
        const target = requireOwnedTeam(lead, team)
        const asked = await asks.ask({ to: target.id, question, context }, { owner: 'project', id: lead.id })
        return `Asked ${target.name} (ask ${asked.id}).`
      },
    } satisfies Tool<typeof teamAskInput>,
    {
      name: 'lead_report',
      description: 'Send a status report or escalation to your Project Lead',
      input: reportInput,
      group: group.name,
      always: ['project'],
      effect: 'send',
      active: isTeam,
      async run({ summary, status, details }, { conversation }) {
        const team = requireTeam(conversation)
        const lead = leadOfTeam(team)
        const problem = agents.canMessage(team.id, lead.id)
        if (problem) throw new Error(problem)
        const sent = await turns.send(agents.sessionOf(lead.id), {
          prompt: reportNotice(team, summary, status, details),
          origin: 'project',
          priority: 'ask',
          label: `${team.name}: ${status}`,
          clientRequestId: `lead_report:${uuid()}`,
        })
        return `Reported to ${lead.name} (${sent.disposition}).`
      },
    } satisfies Tool<typeof reportInput>,
    {
      name: 'lead_ask',
      description: 'Ask your Project Lead a question and receive the answer via project_reply',
      input: leadAskInput,
      group: group.name,
      always: ['project'],
      effect: 'send',
      active: isTeam,
      async run({ question, context }, { conversation }) {
        const team = requireTeam(conversation)
        const lead = leadOfTeam(team)
        const asked = await asks.ask({ to: lead.id, question, context }, { owner: 'project', id: team.id })
        return `Asked ${lead.name} (ask ${asked.id}).`
      },
    } satisfies Tool<typeof leadAskInput>,
    {
      name: 'project_reply',
      description: 'Answer an open question asked by another project agent',
      input: replyInput,
      group: group.name,
      always: ['project'],
      effect: 'send',
      active: isProjectAgent,
      async run({ ask, answer }, { conversation }) {
        const agent = agentOf(conversation)
        if (!agent) throw new Error('Only project agents can use project_reply')
        const replied = await asks.reply({ ask, answer }, { owner: 'project', id: agent.id })
        return `Answered ask ${replied.id}.`
      },
    } satisfies Tool<typeof replyInput>,
  ]

  return joinDisposers(tools.group(group), ...registered.map(tool => tools.register(tool)))
}

export { offerProjectTools, type ProjectToolsDeps }
