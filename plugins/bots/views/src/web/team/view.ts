import { botName, stopsWork, type BotSummary } from '@sand/bots/contract'
import { derive, div, list, show, sig } from '@vaakx-dev/vrui'
import type { JobsParts } from '../jobs/parts'
import { toCheck } from '../memory/health'
import type { Parts } from '../parts'
import { working } from '../work'
import { memberRow, type Member } from './row'

type Filter = 'all' | 'working' | 'held' | 'memory'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'working', label: 'Working' },
  { value: 'held', label: 'Held' },
  { value: 'memory', label: 'To check' },
]

const FILTER_FROM = 6

const byName = (first: BotSummary, second: BotSummary) => botName(first).localeCompare(botName(second))

const matches = (bot: BotSummary, query: string) => [botName(bot), bot.domain].some(text => text.toLowerCase().includes(query))

const passes = (parts: Parts, bot: BotSummary, filter: Filter) => {
  switch (filter) {
    case 'all':
      return true
    case 'working':
      return working(bot)
    case 'held':
      return stopsWork(bot)
    case 'memory':
      return toCheck(parts.memory.health(bot.id)) > 0
  }
}

const teamView = ({ parts, bot }: Pick<JobsParts, 'parts' | 'bot'>) => {
  const { kit } = parts.ctx
  const menu = kit.contextMenu()
  const query = sig('')
  const filter = sig<Filter>('all')
  const members = derive(() => parts.team(bot).toSorted(byName))
  const shown = derive((): Member[] => {
    const lead = parts.store.find(bot)
    const text = query.get().trim().toLowerCase()
    if (!lead) return []
    return members
      .get()
      .filter(member => matches(member, text) && passes(parts, member, filter.get()))
      .map(member => ({ bot: member, lead }))
  })
  const many = () => members.get().length >= FILTER_FROM
  const filters = FILTERS.filter(choice => choice.value !== 'memory' || parts.remembering.get())

  const controls = () =>
    div(
      { class: 'flex flex-wrap items-center gap-2 pb-2' },
      kit.searchField({ bindValue: query, placeholder: 'Search', 'aria-label': 'Search Team Leads' }),
      kit.segmented(filters, filter, value => filter.set(value), { label: 'Filter', class: 'shrink-0' }),
    )

  return kit.pageBody(
    {},
    kit.pageSection(
      { title: 'Team Leads', action: kit.secondaryAction({ size: 'sm', onClick: () => parts.createMember(bot) }, 'New Team Lead') },
      show(many, controls),
      list(shown, member => member.bot.id, member => memberRow(parts, menu, member), div({ class: '-mx-2 flex flex-col gap-px' })),
      show(
        () => !members.get().length,
        () => kit.emptyState({ text: 'No Team Leads yet.' }),
      ),
      show(
        () => members.get().length > 0 && !shown.get().length,
        () => kit.emptyState({ text: 'No matches.' }),
      ),
    ),
    menu.view(),
  )
}

export { teamView }
