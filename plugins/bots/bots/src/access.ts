import type { Priority } from '@sand/turns-contract/contract'
import { type Bot, botName, botRank, type BotRank } from './contract'

interface Target {
  id?: string
  parent: string | null
  projects: string[]
}

type Member = Pick<Bot, 'id' | 'name' | 'parent' | 'projects'>

const TEAM_EDIT = "Team Leads can't make or change bots: use agent workers, or ask your Project Lead"

const PROJECT_EDIT = 'A Project Lead changes only itself and its own Team Leads'

const PLAIN_EDIT = 'A bot without projects changes only itself and other bots without projects'

const JOIN = 'A bot joins a team only when the user or that Project Lead puts it there'

const MESSAGE_REACH: Record<BotRank, string> = {
  team: 'A Team Lead messages only its Project Lead and the Team Leads beside it',
  project: 'A Project Lead messages only its own Team Leads and other Project Leads',
  bot: 'A bot messages only top-level bots, not Team Leads',
}

const WORKER_REACH = "A Team Lead reaches only its own workers, its Project Lead and the Team Leads beside it, not other threads"

const ownedBy = (target: Target, acting: Bot) => target.id === acting.id || target.parent === acting.id

const mayEdit = (acting: Bot, target: Target) => ownedBy(target, acting) || (botRank(acting) === 'bot' && botRank(target) === 'bot')

const joins = (acting: Bot, target: Target, before: Target | undefined) =>
  target.parent !== null && target.parent !== (before?.parent ?? null) && target.parent !== acting.id

const editProblem = (acting: Bot | undefined, target: Target, before?: Target) => {
  if (!acting) return undefined
  const rank = botRank(acting)
  if (rank === 'team') return TEAM_EDIT
  if (joins(acting, target, before)) return JOIN
  if ([before, target].every(one => !one || mayEdit(acting, one))) return undefined
  return rank === 'project' ? PROJECT_EDIT : PLAIN_EDIT
}

const runProblem = (acting: Bot, owner: Bot) => {
  if (ownedBy(owner, acting)) return undefined
  return `Only ${botName(owner)} or its Project Lead can change its jobs, routines and watches`
}

const reaches = (from: Member, to: Member) => {
  switch (botRank(from)) {
    case 'team':
      return to.id === from.parent || to.parent === from.parent
    case 'project':
      return to.parent === from.id || botRank(to) === 'project'
    case 'bot':
      return to.parent === null
  }
}

const startProblem = (acting: Member | undefined) => (acting && botRank(acting) === 'team' ? "Team Leads don't start threads: use agent workers, or ask your Project Lead" : undefined)

const messagePriority = (from: Member, to: Member): Priority => (to.parent === from.id || from.parent === to.id ? 'lead' : 'ask')

const messageProblem = (from: Member | undefined, to: Member | undefined) => {
  if (!from || !to) return undefined
  if (from.id === to.id) return "A bot can't message itself"
  if (reaches(from, to)) return undefined
  return `${botName(to)} is out of reach. ${MESSAGE_REACH[botRank(from)]}`
}

const seeProblem = (from: Member | undefined, to: Member) => {
  if (!from || botRank(from) !== 'team' || from.id === to.id || reaches(from, to)) return undefined
  return `${botName(to)} is out of reach. ${WORKER_REACH}`
}

const threadProblem = (from: Member | undefined, workerOf: Member | undefined) =>
  from && botRank(from) === 'team' && workerOf?.id !== from.id ? WORKER_REACH : undefined

export { editProblem, messagePriority, messageProblem, runProblem, seeProblem, startProblem, type Target, threadProblem }
