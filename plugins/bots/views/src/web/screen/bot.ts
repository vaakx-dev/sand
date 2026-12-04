import { botName, botRoute, type BotPatch, type BotSummary } from '@sand/bots/contract'
import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { lazyValues, type LazyValues } from '@sand/reactive'
import { div, dynamicChild, onRaf, show, span, untrack } from '@vaakx-dev/vrui'
import { chatView } from '../chat/view'
import type { jobsView } from '../jobs/view'
import type { BotView, Parts } from '../parts'
import { automated, shownView } from '../view'
import { faceStateOf } from '../work'

type JobsView = typeof jobsView

const fill = 'flex min-h-0 min-w-0 flex-1 flex-col'

const loadJobs = () => import('../jobs/view').then(({ jobsView }) => jobsView)

const CHOICES: { value: BotView; label: string }[] = [
  { value: 'jobs', label: 'Jobs' },
  { value: 'chat', label: 'Chat' },
]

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
  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-3' },
    dynamicChild(bot, face),
    kit.barTitle(title),
    span({ class: 'flex-1' }),
    dynamicChild(actions, shown => div({ class: 'flex' }, shown.map(actionButton))),
    show(
      () => automated(parts, id),
      () => kit.segmented(CHOICES, view, choose, { label: 'View', class: 'shrink-0' }),
    ),
  )
}

const botScreen = (parts: Parts, jobsViews: LazyValues<JobsView>, route: () => Route): Screen => {
  const id = untrack(route).id ?? ''
  const known = () => Boolean(parts.store.find(id))
  const gone = () => parts.store.bots.get() !== undefined && !known()
  const save = (patch: BotPatch) => void parts.toasts.attempt('Couldn’t save the bot', () => parts.store.update(id, patch))
  const view = () => shownView(parts, id, route().tab)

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
    const jobs = {
      parts,
      bot: id,
      answer: ({ question }: { question: string }) => {
        parts.open(id, 'chat')
        onRaf(() => answer(question), chat)
      },
      reveal: (entry: string) => {
        parts.open(id, 'chat')
        void shownChats.show({ conversation: id, entry, words: [] })
      },
    }
    return div(
      { class: fill },
      show(
        () => view() === 'jobs',
        () => dynamicChild(() => jobsViews.value(loadJobs), loaded => loaded?.(jobs) ?? null),
      ),
      div({ class: fill, hidden: () => view() !== 'chat' }, chat),
    )
  }

  return {
    head: () => headerOf(parts, id, view),
    ready: () => view() !== 'jobs' || jobsViews.settled(loadJobs),
    main: () =>
      div(
        { class: fill },
        show(gone, () => missing(parts)),
        show(known, screen),
      ),
  }
}

export const botScreens = (parts: Parts) => {
  const jobsViews = lazyValues<JobsView>(parts.ctx)
  const prefetch = () => jobsViews.prefetch(loadJobs)
  return {
    render(route: () => Route) {
      prefetch()
      return botScreen(parts, jobsViews, route)
    },
    prefetch,
  }
}
