import { advanced } from '@sand/advanced/contract'
import { threadView } from '@sand/chat/contract'
import { devServers, devServersUpdated } from '@sand/dev-servers/contract'
import { freshEntry } from '@sand/engine/contract'
import { featureState } from '@sand/features/contract'
import { inspector } from '@sand/inspector/contract'
import { jobs, jobsChange } from '@sand/jobs/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { tasksPanel } from '@sand/panel-plan/contract'
import { owned, pulse } from '@sand/reactive'
import { wakeTimer } from '@sand/threads-home/contract'
import { toastsOf } from '@sand/toasts/contract'
import { toolViews, transcript } from '@sand/transcript/contract'
import { lazySheetSlot, type Subject } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { threadRouteKind } from '@sand/web-client/contract'
import { derive, dynamicChild, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { botChats } from './chat/chats'
import { inject } from './context'
import type { Parts } from './parts'
import { activeAgentsView, collectActivity, runningActivityView, type ActivityDeps } from './profile/activity'
import { agentEditor, isManagedAgent } from './profile/details'
import { schedulesBlock } from './schedules'
import { botScreens } from './screen/bot'
import { botsGroups, projectsGroups } from './sidebar'
import { botStore } from './store'
import { botSubject } from './subject'
import { childWatch } from './transcript/children'
import { threadNotice } from './transcript/notification'
import { agentRenderer } from './transcript/tool'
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
      profile(agentId) {
        const current = ctx.shell.current()
        if (current.kind !== agentRoute || current.id !== agentId) ctx.shell.open({ kind: agentRoute, id: agentId })
        ctx.shell.showAside('inspector', true)
      },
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

    const watch = childWatch(ctx, parts.store)
    const openThread = (thread: string) => ctx.shell.open({ kind: threadRouteKind, id: thread })
    const stopAgent = (id: string) => void parts.store.stop(id).catch(error => ctx.report(error))
    const notice = threadNotice(ctx.kit, openThread)
    ctx.watch(transcript, found => {
      if (!found) return
      const views = ctx.get(toolViews)
      return joinDisposers(
        found.entry(freshEntry, () => ctx.kit.textRule('Earlier chat left out')),
        ...(views ? [found.tool('agent', agentRenderer(ctx.kit, views, watch, { open: openThread, stop: stopAgent }))] : []),
        found.notice('agent', notice),
        found.notice('thread', notice),
      )
    })

    const activityChanges = pulse(ctx, [devServersUpdated, jobsChange], [devServers, jobs])
    const activityDeps: ActivityDeps = {
      parts,
      servers: () => ctx.get(devServers),
      jobs: () => ctx.get(jobs),
      read: (subject: Subject) => {
        activityChanges.version.get()
        return collectActivity({
          rootId: subject.session,
          agents: parts.store.agents.get() ?? [],
          servers: ctx.get(devServers)?.list() ?? [],
          jobs: ctx.get(jobs)?.list() ?? [],
        })
      },
    }

    ctx.watch(inspector, found => {
      if (!found) return
      return joinDisposers(
        found.runningCount(subject => (subject.draft ? 0 : activityDeps.read(subject).runningCount)),
        found.row({
          id: 'running-activity',
          group: 'running',
          order: 1,
          shows: subject => !subject.draft && activityDeps.read(subject).runningCount > 0,
          render: subject => runningActivityView(activityDeps, subject),
        }),
        found.row({
          id: 'active-agents',
          group: 'agents',
          order: 2,
          shows: subject => !subject.draft && activityDeps.read(subject).activeAgents.length > 0,
          render: subject => activeAgentsView(activityDeps, subject),
        }),
        found.editor({
          id: 'agent-edit',
          shows: subject => isManagedAgent(parts, subject),
          render: (subject, done) => agentEditor(parts, subject, done),
        }),
      )
    })

    ctx.watch(tasksPanel, found =>
      found?.section({
        id: 'schedules',
        order: 30,
        shows: subject => isManagedAgent(parts, subject),
        render: subject =>
          dynamicChild(
            derive(() => subject().session),
            id => schedulesBlock(parts, id),
          ),
      }),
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
