import { threadView } from '@sand/chat/contract'
import { freshEntry } from '@sand/engine/contract'
import { featureState } from '@sand/features/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { projectMemoryPanel } from '@sand/panel-memory/contract'
import { owned, pulse } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { transcript } from '@sand/transcript/contract'
import { lazySheetSlot } from '@sand/ui-shell/contract'
import { projects, projectsChange, threadChange, threadsChange } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { projectRoute, teamRoute } from '../contract'
import { inject } from './context'
import type { Parts } from './parts'
import { projectScreens, shownView } from './screen/project'
import { teamScreens } from './screen/team'
import { projectsGroups } from './sidebar'
import { projectStore } from './store'
import { projectSubject } from './subject'

const loadSheets = () => import('./sheets')

export default definePlugin({
  name: 'project-views',
  description:
    'Projects in the sidebar with rolled-up status, Project screen (Chat, Team, Memory, Automation, Threads), and Team Lead drill-in',
  inject,
  apply(ctx) {
    const events = pulse(ctx, [projectsChange, threadsChange], [projects])
    ctx.on(threadChange, events.schedule)
    const sheet = lazySheetSlot(ctx, loadSheets)
    const store = projectStore(ctx)
    const parts: Parts = {
      ctx,
      store,
      toasts: toastsOf(ctx),
      remembering: owned(ctx, () => pulse(ctx, [], [featureState]).read(() => ctx.get(featureState)?.on('memory') !== false)),
      memory: owned(ctx, () => pulse(ctx, [], [projectMemoryPanel]).read(() => ctx.get(projectMemoryPanel))),
      threadView: owned(ctx, () => pulse(ctx, [], [threadView]).read(() => ctx.get(threadView))),
      tick: () => {
        events.version.get()
      },
      openProject(projectId, tab) {
        ctx.shell.open({ kind: projectRoute, id: projectId, ...(tab && { tab }) })
      },
      openTeam(agentId) {
        ctx.shell.open({ kind: teamRoute, id: agentId })
      },
      openTeamSheet(projectId, agent) {
        sheet.open(({ teamSheet }) => teamSheet(parts, projectId, agent))
      },
      openJobSheet(agentId, job) {
        sheet.open(({ jobSheet }) => jobSheet(parts, agentId, job))
      },
    }

    ctx.effect(() =>
      ctx.shell.section({
        id: 'projects',
        order: 5,
        groups: () => {
          events.version.get()
          return projectsGroups(parts)
        },
      }),
    )

    const projectsUi = projectScreens(parts)
    const teamsUi = teamScreens(parts)
    ctx.effect(() => ctx.shell.route({ kind: projectRoute, render: projectsUi.render, prefetch: projectsUi.prefetch }))
    ctx.effect(() => ctx.shell.route({ kind: teamRoute, render: teamsUi.render }))

    const subjectOf = projectSubject(parts)
    ctx.effect(() =>
      ctx.shell.subject(({ kind, id, tab }) => {
        if (!id) return undefined
        if (kind === projectRoute) {
          const lead = store.lead(id)
          if (!lead || shownView(parts, tab) !== 'chat') return undefined
          return subjectOf(lead)
        }
        if (kind === teamRoute) {
          const agent = store.find(id)
          return agent && (tab ?? 'chat') === 'chat' ? subjectOf(agent) : undefined
        }
        return undefined
      }),
    )

    ctx.watch(threadView, found =>
      found?.place(thread => {
        const agent = store.find(thread)
        if (!agent) return undefined
        if (agent.role === 'lead') {
          const name = ctx.projects.get(agent.projectId)?.name ?? agent.name
          return { route: { kind: projectRoute, id: agent.projectId, tab: 'chat' }, title: name }
        }
        return { route: { kind: teamRoute, id: agent.id }, title: agent.name }
      }),
    )

    ctx.watch(transcript, found => found?.entry(freshEntry, () => ctx.kit.textRule('Earlier chat left out')))

    ctx.watch(palette, found =>
      found?.source({
        id: 'projects',
        order: 4,
        items: query => {
          if (query.startsWith('/')) return []
          events.version.get()
          return ctx.projects
            .groups()
            .filter(group => !group.archived)
            .map<PaletteItem>(group => ({
              id: `project-lead:${group.id}`,
              group: 'Projects',
              visits: visitsOf({ kind: projectRoute, id: group.id }),
              label: group.name,
              search: store
                .teams(group.id)
                .map(team => `${team.name} ${team.domain}`)
                .join(' '),
              run: () => parts.openProject(group.id),
            }))
        },
      }),
    )
  },
})
