import { threadView } from '@sand/chat/contract'
import { devServers, devServersUpdated } from '@sand/dev-servers/contract'
import { freshEntry } from '@sand/engine/contract'
import { featureState } from '@sand/features/contract'
import { inspector } from '@sand/inspector/contract'
import { jobs, jobsChange } from '@sand/jobs/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { tasksPanel } from '@sand/panel/contract'
import { owned, pulse, derive, sig, lazyValue } from '@sand/reactive'
import { advanced } from '@sand/settings/contract'
import { wakeTimer } from '@sand/threads-home/contract'
import { toastsOf } from '@sand/toasts/contract'
import { toolViews, transcript } from '@sand/transcript/contract'
import { lazySheetSlot, type Subject } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { threadRouteKind } from '@sand/web-client/contract'
import { Watch } from '@sand/web-client/web/contract'
import { definePlugin } from 'drydock'
import { botChats } from './chat/chats'
import { inject } from './context'
import type { Parts } from './parts'
import { collectActivity, type ActivityDeps } from './profile/snapshot'
import { botsGroups } from './sidebar'
import { botStore } from './store'
import { botSubject } from './subject'
import { childWatch } from './transcript/children'
import { threadNotice } from './transcript/notification'
import { agentRenderer } from './transcript/tool'
import { agentName, agentRoute } from './work'

const loadSheets = () => import('./sheets')

function paletteItems(parts: Parts): PaletteItem[] {
  const bots = parts.store.bots() ?? []
  return [
    ...bots.map<PaletteItem>(agent => ({
      id: `bot:${agent.id}`,
      group: 'Bots',
      face: { id: agent.id, tint: agent.color },
      visits: visitsOf({ kind: agentRoute, id: agent.id }),
      label: agentName(agent),
      search: agent.group ?? '',
      run: () => parts.open(agent.id),
    })),
    { id: 'bot:new', group: 'Bots', icon: 'plus', label: 'New bot…', run: () => parts.create() },
  ]
}

export default definePlugin({
  name: 'agent-views',
  description: 'Bots in the sidebar with collapsible folders, shared clean chat screen, profiles, schedules and Saved Folders',
  inject,
  apply(ctx) {
    const chats = botChats(ctx)
    const sheet = lazySheetSlot(ctx, loadSheets)
    const parts: Parts = {
      ctx,
      store: botStore(ctx),
      toasts: toastsOf(ctx),
      advanced: owned(ctx, () => {
        const read = pulse(ctx, [], [advanced]).read(() => ctx.get(advanced)?.on() ?? false)
        return derive(() => read.get())
      }),
      remembering: owned(ctx, () => {
        const read = pulse(ctx, [], [featureState]).read(() => ctx.get(featureState)?.on('memory') !== false)
        return derive(() => read.get())
      }),
      threadView: owned(ctx, () => {
        const read = pulse(ctx, [], [threadView]).read(() => ctx.get(threadView))
        return derive(() => read.get())
      }),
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

    void parts.store.selected.resolve()
    const groups = botsGroups(parts)
    const woke = sig(0)
    wakeTimer(ctx, ctx.threads, () => woke.update(count => count + 1))
    ctx.effect(() =>
      ctx.shell.section({
        id: 'bots',
        order: 10,
        groups: () => {
          woke.get()
          return groups()
        },
      }),
    )

    const screens = lazyValue(ctx, () => import('./screen/bot'))
    ctx.effect(() => ctx.shell.route({
      kind: agentRoute,
      render(route) {
        const id = route().id ?? ''
        return {
          ready: screens.settled,
          head: () => <Watch source={screens.value}>{view => view?.headerOf(parts, id)}</Watch>,
          main: () => <Watch source={screens.value}>{view => view?.agentBody(parts, id)}</Watch>,
        }
      },
      prefetch(route) {
        screens.prefetch()
        if (route.id && !ctx.threads.get(route.id)?.loaded) void ctx.threads.load(route.id)
      },
    }))

    const readSubject = botSubject(parts)
    let previous: Subject | undefined
    ctx.effect(() =>
      ctx.shell.subject(({ kind, id }) => {
        if (kind !== agentRoute || !id || parts.store.pendingCreate(id)) return undefined
        const agent = parts.store.find(id)
        if (!agent) return
        const next = readSubject(agent)
        if (previous?.session === id && previous.device === next.device && previous.cwd === next.cwd) return previous
        previous = next
        return next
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
        ...(views
          ? ['agent', 'agent_search', 'agent_get', 'agent_create', 'agent_send', 'agent_update', 'agent_wait', 'agent_stop', 'agent_delete'].map(name =>
              found.tool(name, agentRenderer(ctx.kit, views, watch, { open: openThread, stop: stopAgent })),
            )
          : []),
        found.notice('agent', notice),
        found.notice('thread', notice),
      )
    })

    ctx.watch(devServers, servers => {
      if (!servers) return
      const owners = () => {
        for (const { session } of servers.list()) void parts.store.selected.load(session).catch(ctx.report)
      }
      owners()
      return ctx.on(devServersUpdated, owners)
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
          agents: parts.store.agents() ?? [],
          servers: ctx.get(devServers)?.list() ?? [],
          jobs: ctx.get(jobs)?.list() ?? [],
        })
      },
    }

    const isManagedAgent = (subject: Subject) => !subject.draft && parts.store.find(subject.session)?.role === 'bot'
    const activity = lazyValue(ctx, () => import('./profile/activity'))
    const editor = lazyValue(ctx, () => import('./profile/details'))
    const schedules = lazyValue(ctx, () => import('./schedules'))

    ctx.watch(inspector, found => {
      if (!found) return
      return joinDisposers(
        found.activitySummary(subject => (subject.draft ? '' : activityDeps.read(subject).summary)),
        found.row({
          id: 'running-activity',
          group: 'running',
          order: 1,
          shows: subject => {
            if (subject.draft) return false
            const { servers, jobs } = activityDeps.read(subject)
            return servers.length + jobs.length > 0
          },
          render: subject => <Watch source={activity.value}>{view => view?.runningActivityView(activityDeps, subject)}</Watch>,
        }),
        found.row({
          id: 'active-agents',
          group: 'agents',
          order: 2,
          shows: subject => !subject.draft && activityDeps.read(subject).activeAgents.length > 0,
          render: subject => <Watch source={activity.value}>{view => view?.activeAgentsView(activityDeps, subject)}</Watch>,
        }),
        found.editor({
          id: 'agent-edit',
          shows: isManagedAgent,
          render: (subject, done) => <Watch source={editor.value}>{view => view?.agentEditor(parts, subject, done)}</Watch>,
        }),
      )
    })

    ctx.watch(tasksPanel, found =>
      found?.section({
        id: 'schedules',
        order: 30,
        shows: isManagedAgent,
        render: subject => (
          <Watch source={schedules.value}>
            {view => view && <Watch source={() => subject().session}>{id => view.schedulesBlock(parts, id)}</Watch>}
          </Watch>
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
