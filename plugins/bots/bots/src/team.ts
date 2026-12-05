import { type Bot, botName, botRank } from './contract'

const within = (inner: string[], outer: string[]) => inner.every(project => outer.includes(project))

const leadProblem = (bot: Bot, parent: Bot | undefined, children: Bot[]) => {
  if (bot.parent === bot.id) return "A bot can't be its own Project Lead"
  if (!parent) return `No bot ${bot.parent}`
  if (botRank(parent) !== 'project') return `${botName(parent)} isn't a Project Lead: a top-level bot with projects`
  if (children.length) return `${botName(bot)} has Team Leads, so it can't be one`
  if (!within(bot.projects, parent.projects)) return `A Team Lead works only on its Project Lead's projects: ${parent.projects.join(', ')}`
  return undefined
}

const childrenProblem = (bot: Bot, children: Bot[]) => {
  if (!children.length) return undefined
  if (!bot.projects.length) return `${botName(bot)} has Team Leads, so it needs a project`
  const outside = children.find(child => !within(child.projects, bot.projects))
  return outside && `${botName(outside)}, a Team Lead of ${botName(bot)}, works on ${outside.projects.join(', ')}: narrow or move it first`
}

export const teamProblem = (bot: Bot, roster: Bot[]) => {
  const children = roster.filter(other => other.parent === bot.id)
  if (bot.parent === null) return childrenProblem(bot, children)
  const parent = roster.find(other => other.id === bot.parent)
  return leadProblem(bot, parent, children)
}
