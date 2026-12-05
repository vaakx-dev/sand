import { botRank, type BotSummary } from '@sand/bots/contract'
import { automationsOf, type BotView, type Parts } from './parts'

const VIEWS: BotView[] = ['team', 'memory', 'jobs', 'chat', 'watches']

const LABELS: Record<BotView, string> = { team: 'Team', memory: 'Memory', jobs: 'Jobs', chat: 'Chat', watches: 'Watches' }

const watched = (parts: Parts, bot: string) => automationsOf(parts, bot).length > 0

const automated = (parts: Parts, bot: BotSummary) => bot.jobs.length > 0 || watched(parts, bot.id)

const memberViews = (parts: Parts, bot: BotSummary): BotView[] => [
  ...(parts.remembering.get() ? (['memory'] as const) : []),
  'chat',
  ...(watched(parts, bot.id) ? (['watches'] as const) : []),
]

const ownViews = (parts: Parts, bot: BotSummary): BotView[] => (automated(parts, bot) ? ['jobs', 'chat'] : ['chat'])

const viewsOf = (parts: Parts, id: string): BotView[] => {
  const bot = parts.store.find(id)
  if (!bot) return ['chat']
  switch (botRank(bot)) {
    case 'team':
      return memberViews(parts, bot)
    case 'project':
      return ['team', ...ownViews(parts, bot)]
    case 'bot':
      return ownViews(parts, bot)
  }
}

const firstView = (parts: Parts, id: string, views: BotView[]): BotView => {
  if (views.includes('memory')) return 'memory'
  const jobs = views.includes('jobs') && Boolean(parts.store.find(id)?.jobs.length)
  return jobs ? 'jobs' : 'chat'
}

const viewOf = (tab: string | undefined) => VIEWS.find(view => view === tab)

const shownView = (parts: Parts, id: string, tab: string | undefined): BotView => {
  const views = viewsOf(parts, id)
  const asked = views.find(view => view === tab)
  return asked ?? firstView(parts, id, views)
}

const viewChoices = (views: BotView[]) => views.map(value => ({ value, label: LABELS[value] }))

export { shownView, viewChoices, viewOf, viewsOf }
