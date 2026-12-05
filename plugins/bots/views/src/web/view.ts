import type { BotSummary } from '@sand/bots/contract'
import { automationsOf, type BotView, type Parts } from './parts'

const VIEWS: BotView[] = ['jobs', 'chat', 'memory', 'watches']

const LABELS: Record<BotView, string> = { jobs: 'Jobs', chat: 'Chat', memory: 'Memory', watches: 'Watches' }

const watched = (parts: Parts, bot: string) => automationsOf(parts, bot).length > 0

const automated = (parts: Parts, bot: BotSummary) => bot.jobs.length > 0 || watched(parts, bot.id)

const viewsOf = (parts: Parts, id: string): BotView[] => {
  const bot = parts.store.find(id)
  if (!bot) return ['chat']
  return [
    ...(automated(parts, bot) ? (['jobs'] as const) : []),
    'chat',
    ...(parts.remembering.get() ? (['memory'] as const) : []),
  ]
}

const firstView = (parts: Parts, id: string, views: BotView[]): BotView => {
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
