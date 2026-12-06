import { advanced } from '@sand/advanced/contract'
import type { AgentSummary } from '@sand/agents/contract'
import {
  botAutomations,
  botProfile,
  botRoster,
  botRoute,
  botViews,
  changeEntry,
  morningEntry,
  runEntry,
  type BotAutomationSource,
  type BotProfileSection,
  type BotSummary,
  type ChangeEntry,
  type MorningEntry,
} from '@sand/bots/contract'
import { threadView } from '@sand/chat/contract'
import { freshEntry } from '@sand/engine/contract'
import { featureState } from '@sand/features/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { owned, pulse } from '@sand/reactive'
import { wakeTimer } from '@sand/threads-home/contract'
import { toastsOf } from '@sand/toasts/contract'
import { transcript } from '@sand/transcript/contract'
import { lazySheetSlot } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { changeNote } from './chat/change'
import { botChats } from './chat/chats'
import { inject } from './context'
import { morningNote } from './jobs/morning'
import { runNote } from './jobs/run'
import type { Parts } from './parts'
import { registry } from './registry'
import { botScreens } from './screen/bot'
import { botsGroups, projectsGroups } from './sidebar'
import { botStore } from './store'
import { botSubject } from './subject'
import { agentName } from './work'

const loadSheets = () => import('./sheets')

function toBotSummary(agent: AgentSummary): BotSummary {
  return {
    id: agent.id,
    name: agent.name,
    initial: agent.initial,
    color: agent.color,
    computer: agent.computer,
    paused: agent.paused,
    budget: agent.budget,
    folderId: agent.group ?? null,
    turnsPerHour: agent.turnsPerHour,
    turnsPerDay: agent.turnsPerDay,
    tokensPerHour: agent.tokensPerHour,
    tokensPerDay: agent.tokensPerDay,
    model: agent.model,
    effort: agent.effort,
    speed: agent.speed,
    created: agent.created,
    updated: agent.updated,
    folder: agent.cwd ?? '',
    subagents: agent.activeChildren.filter(child => child.role === 'sub').map(child => child.created),
    background: agent.activeChildren.filter(child => child.role === 'internal').map(child => child.created),
    talked: agent.talked,
    status: agent.status,
    ...(agent.waiting && { waiting: agent.waiting }),
    ...(agent.hold && { hold: agent.hold }),
    ...(agent.limit && { limit: agent.limit }),
    ...(agent.last && { last: agent.last }),
    spent: agent.spent,
    spentOwn: agent.spentOwn,
    jobs: [],
  }
}

function paletteItems(parts: Parts): PaletteItem[] {
  const projects = parts.store.projects.get() ?? []
  const bots = parts.store.bots.get() ?? []
  return [
    ...projects.map<PaletteItem>(agent => ({
      id: `project:${agent.id}`,
      group: 'Projects',
      face: { id: agent.id, tint: agent.color },
      visits: visitsOf({ kind: botRoute, id: agent.id }),
      label: agentName(agent),
      search: agent.group ?? '',
      run: () => parts.open(agent.id),
    })),
    { id: 'project:new', group: 'Projects', icon: 'plus', label: 'New project…', run: () => parts.create({ role: 'project' }) },
    ...bots.map<PaletteItem>(agent => ({
      id: `bot:${agent.id}`,
      group: 'Bots',
      face: { id: agent.id, tint: agent.color },
      visits: visitsOf({ kind: botRoute, id: agent.id }),
      label: agentName(agent),
      search: agent.group ?? '',
      run: () => parts.open(agent.id),
    })),
    { id: 'bot:new', group: 'Bots', icon: 'plus', label: 'New bot…', run: () => parts.create({ role: 'bot' }) },
  ]
}

export default definePlugin({
  name: 'bot-views',
  description:
    'Projects and Bots in the sidebar with collapsible folders, shared clean chat screen, profiles, schedules and Saved Folders',
  inject,
  apply(ctx) {
    const sections = registry<BotProfileSection>()
    const automationSources = registry<BotAutomationSource>()
    const chats = botChats(ctx)
    const sheet = lazySheetSlot(ctx, loadSheets)
    const parts: Parts = {
      ctx,
      store: botStore(ctx),
      toasts: toastsOf(ctx),
      advanced: owned(ctx, () => pulse(ctx, [], [advanced]).read(() => ctx.get(advanced)?.on() ?? false)),
      remembering: owned(ctx, () => pulse(ctx, [], [featureState]).read(() => ctx.get(featureState)?.on('memory') !== false)),
      threadView: owned(ctx, () => pulse(ctx, [], [threadView]).read(() => ctx.get(threadView))),
      chat: agentId => chats.thread(agentId),
      sections,
      automationSources,
      open(agentId) {
        ctx.shell.open({ kind: botRoute, id: agentId })
      },
      profile: agentId => sheet.open(({ profileSheet }) => profileSheet(parts, agentId)),
      create: options => sheet.open(({ newBotSheet }) => newBotSheet(parts, options)),
    }

    ctx.provide(botViews, { open: agentId => parts.open(agentId) })
    ctx.provide(botRoster, {
      list: () => parts.store.roster.get()?.map(toBotSummary),
      find: id => {
        const found = parts.store.find(id)
        return found && (found.role === 'bot' || found.role === 'project') ? toBotSummary(found) : undefined
      },
    })
    ctx.provide(botProfile, { section: sections.add })
    ctx.provide(botAutomations, { source: automationSources.add })

    const woke = sig(0)
    wakeTimer(ctx, ctx.threads, () => woke.update(count => count + 1))
    ctx.effect(() =>
      ctx.shell.section({
        id: 'projects',
        order: 5,
        groups: () => {
          woke.get()
          return projectsGroups(parts)
        },
      }),
    )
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
      ctx.shell.subject(({ kind, id }) => {
        const agent = kind === botRoute && id ? parts.store.find(id) : undefined
        return agent ? subjectOf(agent) : undefined
      }),
    )

    ctx.watch(threadView, found =>
      found?.place(thread => {
        const agent = parts.store.find(thread)
        return agent && agent.role !== 'thread' ? { route: { kind: botRoute, id: agent.id }, title: agentName(agent) } : undefined
      }),
    )

    ctx.watch(
      transcript,
      found =>
        found &&
        joinDisposers(
          found.entry(changeEntry, entry => changeNote(ctx.kit, entry.data as ChangeEntry)),
          found.entry(runEntry, (entry, agentId) => runNote(ctx.kit, entry, () => chats.path(agentId))),
          found.entry(morningEntry, (entry, agentId) =>
            morningNote(ctx.kit, (entry.data as MorningEntry).lines, {
              lead: agentName(parts.store.find(agentId) ?? {}),
              show: () => parts.open(agentId),
            }),
          ),
          found.entry(freshEntry, () => ctx.kit.textRule('Earlier chat left out')),
        ),
    )

    ctx.watch(palette, found =>
      found?.source({
        id: 'bots',
        order: 5,
        items: query => (query.startsWith('/') ? [] : paletteItems(parts)),
      }),
    )
  },
})
