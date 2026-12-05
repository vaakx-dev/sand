import { advanced } from '@sand/advanced/contract'
import {
  botAutomations,
  botName,
  botProfile,
  botRoster,
  botRoute,
  botViews,
  changeEntry,
  morningEntry,
  runEntry,
  type BotAutomationSource,
  type BotProfileSection,
  type ChangeEntry,
  type MorningEntry,
} from '@sand/bots/contract'
import { threadView } from '@sand/chat/contract'
import { freshEntry } from '@sand/engine/contract'
import { featureState } from '@sand/features/contract'
import { wakeTimer } from '@sand/threads-home/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { owned, pulse } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { transcript } from '@sand/transcript/contract'
import { joinDisposers } from '@sand/util'
import { projects, projectsChange } from '@sand/web-client/contract'
import { lazySheetSlot } from '@sand/ui-shell/contract'
import { sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { changeNote } from './chat/change'
import { botChats } from './chat/chats'
import { inject } from './context'
import { morningNote } from './jobs/morning'
import { botMemories } from './memory/store'
import { runNote } from './jobs/run'
import { projectNames, type Parts } from './parts'
import { registry } from './registry'
import { botScreens } from './screen/bot'
import { botsGroups } from './sidebar'
import { botStore } from './store'
import { botSubject } from './subject'
import { shownView, viewOf } from './view'

const loadSheets = () => import('./sheets')

export default definePlugin({
  name: 'bot-views',
  description:
    "Bots and Projects in the sidebar, loose or in folders that fold, each staying in place while it works and showing its status, a Project rolling up its Team Leads'; Snoozed bots fold away; each bot's screen with its jobs and its chat, a Project Lead's Team of Team Leads, and a Team Lead's memory, chat and watches; profiles, New bot and New Team Lead",
  inject,
  apply(ctx) {
    const sections = registry<BotProfileSection>()
    const automationSources = registry<BotAutomationSource>()
    const known = pulse(ctx, [projectsChange], [projects])
    const chats = botChats(ctx)
    const sheet = lazySheetSlot(ctx, loadSheets)
    const parts: Parts = {
      ctx,
      store: botStore(ctx),
      memory: botMemories(ctx),
      toasts: toastsOf(ctx),
      projects: owned(ctx, () => known.read(() => [...ctx.projects.groups(), ...ctx.projects.archived()])),
      shown(project) {
        known.version.get()
        return ctx.projects.shown({ project })
      },
      advanced: owned(ctx, () => pulse(ctx, [], [advanced]).read(() => ctx.get(advanced)?.on() ?? false)),
      remembering: owned(ctx, () => pulse(ctx, [], [featureState]).read(() => ctx.get(featureState)?.on('memory') !== false)),
      threadView: owned(ctx, () => pulse(ctx, [], [threadView]).read(() => ctx.get(threadView))),
      chat: bot => chats.thread(bot),
      team: lead => (parts.store.bots.get() ?? []).filter(bot => bot.parent === lead),
      sections,
      automationSources,
      open(bot, view) {
        ctx.shell.open({ kind: botRoute, id: bot, ...(view && { tab: view }) })
      },
      showJob(bot, job) {
        parts.open(bot, 'jobs')
        document.querySelector(`[data-job="${CSS.escape(job)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      },
      profile: bot => sheet.open(({ profileSheet }) => profileSheet(parts, bot)),
      create: () => sheet.open(({ newBotSheet }) => newBotSheet(parts)),
      createMember: lead => sheet.open(({ newMemberSheet }) => newMemberSheet(parts, lead)),
    }

    ctx.provide(botViews, { open: (bot, tab) => parts.open(bot, viewOf(tab)) })
    ctx.provide(botRoster, { list: () => parts.store.bots.get(), find: parts.store.find })
    ctx.provide(botProfile, { section: sections.add })
    ctx.provide(botAutomations, { source: automationSources.add })

    const woke = sig(0)
    wakeTimer(ctx, ctx.threads, () => woke.update(count => count + 1))
    ctx.effect(() =>
      ctx.shell.section({
        id: 'bots',
        order: 10,
        groups: () => {
          woke.get()
          return botsGroups(parts)
        },
      }),
    )
    const screens = botScreens(parts)
    ctx.effect(() => ctx.shell.route({ kind: botRoute, render: screens.render, prefetch: screens.prefetch }))
    const subjectOf = botSubject(parts)
    ctx.effect(() =>
      ctx.shell.subject(({ kind, id, tab }) => {
        const bot = kind === botRoute && id ? parts.store.find(id) : undefined
        if (!bot || shownView(parts, bot.id, tab) !== 'chat') return undefined
        return subjectOf(bot)
      }),
    )
    ctx.watch(threadView, found =>
      found?.place(thread => {
        const bot = parts.store.find(thread)
        return bot && { route: { kind: botRoute, id: bot.id, tab: 'chat' }, title: botName(bot) }
      }),
    )

    ctx.watch(
      transcript,
      found =>
        found &&
        joinDisposers(
          found.entry(changeEntry, entry => changeNote(ctx.kit, entry.data as ChangeEntry)),
          found.entry(runEntry, (entry, bot) => runNote(ctx.kit, entry, () => chats.path(bot))),
          found.entry(morningEntry, (entry, bot) =>
            morningNote(ctx.kit, (entry.data as MorningEntry).lines, {
              lead: botName(parts.store.find(bot) ?? { name: '' }),
              show: line => parts.showJob(line.from?.bot ?? bot, line.job),
            }),
          ),
          found.entry(freshEntry, () => ctx.kit.textRule('Earlier chat left out')),
        ),
    )
    ctx.watch(palette, found =>
      found?.source({
        id: 'bots',
        order: 5,
        items: query =>
          query.startsWith('/')
            ? []
            : [
                ...(parts.store.bots.get() ?? []).map<PaletteItem>(bot => ({
                  id: `bot:${bot.id}`,
                  group: 'Bots',
                  face: { id: bot.id, tint: bot.color },
                  visits: visitsOf({ kind: botRoute, id: bot.id }),
                  label: botName(bot),
                  detail: projectNames(parts, bot.projects),
                  search: bot.jobs.map(job => job.title).join(' '),
                  run: () => parts.open(bot.id),
                })),
                { id: 'bot:new', group: 'Bots', icon: 'plus', label: 'New bot…', run: () => parts.create() },
              ],
      }),
    )
  },
})
