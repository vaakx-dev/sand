import { advanced } from '@sand/advanced/contract'
import { threadView } from '@sand/chat/contract'
import { freshEntry } from '@sand/engine/contract'
import { featureState } from '@sand/features/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { owned, pulse } from '@sand/reactive'
import { wakeTimer } from '@sand/threads-home/contract'
import { toastsOf } from '@sand/toasts/contract'
import { transcript } from '@sand/transcript/contract'
import { lazySheetSlot } from '@sand/ui-shell/contract'
import { sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { botChats } from './chat/chats'
import { inject } from './context'
import type { Parts } from './parts'
import { botScreens } from './screen/bot'
import { botsGroups, projectsGroups } from './sidebar'
import { botStore } from './store'
import { botSubject } from './subject'
import { agentName, agentRoute } from './work'

const loadSheets = () => import('./sheets')

function paletteItems(parts: Parts): PaletteItem[] {
  const projects = parts.store.projects.get() ?? []
  const bots = parts.store.bots.get() ?? []
  return [
    ...projects.map<PaletteItem>(agent => ({
      id: `project:${agent.id}`,
      group: 'Projects',
      face: { id: agent.id, tint: agent.color },
      visits: visitsOf({ kind: agentRoute, id: agent.id }),
      label: agentName(agent),
      search: agent.group ?? '',
      run: () => parts.open(agent.id),
    })),
    { id: 'project:new', group: 'Projects', icon: 'plus', label: 'New project…', run: () => parts.create({ role: 'project' }) },
    ...bots.map<PaletteItem>(agent => ({
      id: `bot:${agent.id}`,
      group: 'Bots',
      face: { id: agent.id, tint: agent.color },
      visits: visitsOf({ kind: agentRoute, id: agent.id }),
      label: agentName(agent),
      search: agent.group ?? '',
      run: () => parts.open(agent.id),
    })),
    { id: 'bot:new', group: 'Bots', icon: 'plus', label: 'New bot…', run: () => parts.create({ role: 'bot' }) },
  ]
}

export default definePlugin({
  name: 'agent-views',
  description:
    'Projects and Bots in the sidebar with collapsible folders, shared clean chat screen, profiles, schedules and Saved Folders',
  inject,
  apply(ctx) {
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
      open(agentId) {
        ctx.shell.open({ kind: agentRoute, id: agentId })
      },
      profile: agentId => sheet.open(({ profileSheet }) => profileSheet(parts, agentId)),
      create: options => sheet.open(({ newBotSheet }) => newBotSheet(parts, options)),
    }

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
    ctx.effect(() => ctx.shell.route({ kind: agentRoute, render: screens.render, prefetch: screens.prefetch }))

    const subjectOf = botSubject(parts)
    ctx.effect(() =>
      ctx.shell.subject(({ kind, id }) => {
        if (kind !== agentRoute || !id || parts.store.pendingCreate(id)) return undefined
        const agent = parts.store.find(id)
        return agent ? subjectOf(agent) : undefined
      }),
    )

    ctx.watch(threadView, found =>
      found?.place(thread => {
        const agent = parts.store.find(thread)
        return agent && agent.role !== 'thread' ? { route: { kind: agentRoute, id: agent.id }, title: agentName(agent) } : undefined
      }),
    )

    ctx.watch(transcript, found => found?.entry(freshEntry, () => ctx.kit.textRule('Earlier chat left out')))

    ctx.watch(palette, found =>
      found?.source({
        id: 'bots',
        order: 5,
        items: query => (query.startsWith('/') ? [] : paletteItems(parts)),
      }),
    )
  },
})
