import { botName } from '@sand/bots/contract'
import type { Trigger, TriggerItem } from '@sand/composer/contract'
import { matching, uuid } from '@sand/util'
import { botKind } from '../contract'
import type { Roster, RosterAgent } from './roster'

interface BotItem extends TriggerItem {
  bot: RosterAgent
}

function descriptionOf(agent: RosterAgent) {
  const jobs = agent.jobs?.map(job => job.title).join(', ').slice(0, 80)
  if (jobs) return jobs
  if (agent.group) return agent.group
  return agent.role === 'project' ? 'Project' : 'Bot'
}

export const botTrigger = (roster: Roster): Trigger<BotItem> => ({
  char: '@',
  label: 'bots',
  items(query) {
    const agents = roster.list()
    return matching(
      agents.map(botName),
      query,
      true,
    ).map((index): BotItem => {
      const bot = agents[index]!
      return { label: botName(bot), description: descriptionOf(bot), icon: bot.role === 'project' ? 'folder' : 'bot', bot }
    })
  },
  accept: ({ bot }) => ({ v: 1, id: uuid(), kind: botKind, label: botName(bot), data: { id: bot.id } }),
})
