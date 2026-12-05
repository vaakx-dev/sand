import { botName, botRoute, type BotSummary } from '@sand/bots/contract'
import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { lazyValues, type LazyValues } from '@sand/reactive'
import { div, dynamicChild, onRaf, show, span, untrack } from '@vaakx-dev/vrui'
import { chatView } from '../chat/view'
import type { JobsParts } from '../jobs/parts'
import { saveBot, type BotView, type Parts } from '../parts'
import { shownView, viewChoices, viewsOf } from '../view'
import { faceStateOf } from '../work'

type Page = (page: JobsParts) => HTMLElement

type PageView = Exclude<BotView, 'chat'>

const fill = 'flex min-h-0 min-w-0 flex-1 flex-col'

const PAGES: Record<PageView, () => Promise<Page>> = {
  jobs: () => import('../jobs/view').then(({ jobsView }) => jobsView),
  team: () => import('../team/view').then(({ teamView }) => teamView),
  memory: () => import('../memory/view').then(({ memoryView }) => memoryView),
  watches: () => import('../watches/view').then(({ watchesView }) => watchesView),
}

const missing = ({ ctx: { kit } }: Parts) => kit.pageBody({}, kit.emptyState({ text: 'This bot is gone.' }))

const headerOf = (parts: Parts, id: string, view: () => BotView) => {
  const { kit } = parts.ctx
  const bot = () => parts.store.find(id)
  const title = () => botName(bot() ?? { name: '' })
  const face = (found: BotSummary | undefined) => {
    if (!found) return null
    const state = faceStateOf(found)
    return span({ class: 'shrink-0' }, kit.botFace(id, found.color, 26, state ? { state, label: botName(found) } : { label: botName(found) }))
  }
  const choose = (tab: BotView) => parts.ctx.shell.open({ kind: botRoute, id, tab }, { replace: true })
  const actions = () => (view() === 'chat' ? parts.ctx.shownChats.actions() : [])
  const actionButton = ({ label, icon, run }: ChatAction) => kit.iconButton({ title: label, 'aria-label': label, onClick: () => run(id) }, kit.icon(icon))
  const views = () => viewsOf(parts, id)
  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-3' },
    dynamicChild(bot, face),
    kit.barTitle(title),
    span({ class: 'flex-1' }),
    dynamicChild(actions, shown => div({ class: 'flex' }, shown.map(actionButton))),
    dynamicChild(views, shown => (shown.length > 1 ? kit.segmented(viewChoices(shown), view, choose, { label: 'View', class: 'shrink-0' }) : null)),
  )
}

const pageOf = (view: BotView) => (view === 'chat' ? undefined : PAGES[view])

const botScreen = (parts: Parts, pages: LazyValues<Page>, route: () => Route): Screen => {
  const id = untrack(route).id ?? ''
  const known = () => Boolean(parts.store.find(id))
  const gone = () => parts.store.bots.get() !== undefined && !known()
  const save = saveBot(parts, id)
  const view = () => shownView(parts, id, route().tab)
  const page = () => pageOf(view())

  const screen = () => {
    const { composer, shownChats } = parts.ctx
    const chat = chatView({
      parts,
      id,
      bot: () => parts.store.find(id),
      shown: () => view() === 'chat',
      profile: () => parts.profile(id),
      resume: () => save({ paused: false }),
    })
    const answer = (question: string) => {
      composer.quote(question)
      composer.focus()
    }
    const shared: JobsParts = {
      parts,
      bot: id,
      answer: ({ question }) => {
        parts.open(id, 'chat')
        onRaf(() => answer(question), chat)
      },
      reveal: entry => {
        parts.open(id, 'chat')
        void shownChats.show({ conversation: id, entry, words: [] })
      },
    }
    return div(
      { class: fill },
      dynamicChild(page, load => (load ? dynamicChild(() => pages.value(load), loaded => loaded?.(shared) ?? null) : null)),
      div({ class: fill, hidden: () => view() !== 'chat' }, chat),
    )
  }

  return {
    head: () => headerOf(parts, id, view),
    back: () => {
      const parent = parts.store.find(id)?.parent
      return parent ? { kind: botRoute, id: parent, tab: 'team' } : undefined
    },
    ready: () => {
      const load = page()
      return !load || pages.settled(load)
    },
    main: () =>
      div(
        { class: fill },
        show(gone, () => missing(parts)),
        show(known, screen),
      ),
  }
}

export const botScreens = (parts: Parts) => {
  const pages = lazyValues<Page>(parts.ctx)
  const prefetch = (route: Route) => {
    const load = route.id && pageOf(shownView(parts, route.id, route.tab))
    if (load) pages.prefetch(load)
  }
  return {
    render(route: () => Route) {
      prefetch(untrack(route))
      return botScreen(parts, pages, route)
    },
    prefetch,
  }
}
