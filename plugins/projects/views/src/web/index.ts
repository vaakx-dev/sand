import { threadView } from '@sand/chat/contract'
import { freshEntry } from '@sand/engine/contract'
import { inspector } from '@sand/inspector/contract'
import { palette, visitsOf, type PaletteItem } from '@sand/palette/contract'
import { panel } from '@sand/panel/contract'
import { projectMemoryPanel } from '@sand/panel-memory/contract'
import { owned, pulse } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { transcript } from '@sand/transcript/contract'
import { lazySheetSlot, type Subject } from '@sand/ui-shell/contract'
import { projects, projectsChange, threadChange, threadsChange } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { projectRoute } from '../contract'
import { inject } from './context'
import type { Parts } from './parts'
import { projectScreens } from './screen/project'
import { projectsGroups } from './sidebar'
import { teamSummary } from './status'
import { projectStore } from './store'
import { projectSubject } from './subject'
import { teamPanel } from './team/panel'

const loadSheets = () => import('./sheets')

export default definePlugin({
  name: 'project-views',
  description: 'Projects in the sidebar with rolled-up status, clean Project chat screen, and Team Leads right panel',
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
      memory: owned(ctx, () => pulse(ctx, [], [projectMemoryPanel]).read(() => ctx.get(projectMemoryPanel))),
      threadView: owned(ctx, () => pulse(ctx, [], [threadView]).read(() => ctx.get(threadView))),
      tick: () => {
        events.version.get()
      },
      openProject(projectId) {
        ctx.shell.open({ kind: projectRoute, id: projectId })
      },
      openTeamSheet(projectId, agent) {
        sheet.open(({ teamSheet }) => teamSheet(parts, projectId, agent))
      },
    }

    const projectIdOf = (subject: Subject) => store.find(subject.session)?.projectId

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
    ctx.effect(() => ctx.shell.route({ kind: projectRoute, render: projectsUi.render, prefetch: projectsUi.prefetch }))

    const subjectOf = projectSubject(parts)
    ctx.effect(() =>
      ctx.shell.subject(({ kind, id }) => {
        if (kind !== projectRoute || !id) return undefined
        const lead = store.lead(id)
        return lead ? subjectOf(lead) : undefined
      }),
    )

    const team = teamPanel(parts, projectIdOf)
    ctx.watch(panel, found =>
      found?.tab({
        id: 'team',
        label: 'Team',
        icon: 'users',
        order: 8,
        shows: subject => subject.owner === 'project' && projectIdOf(subject) !== undefined,
        head: team.head,
        render: team.render,
      }),
    )

    ctx.watch(inspector, found =>
      found?.row({
        id: 'project-team',
        group: 'team',
        order: 50,
        shows: subject => subject.owner === 'project' && projectIdOf(subject) !== undefined,
        render: subject =>
          ctx.kit.cardItem(
            {
              lead: ctx.kit.icon('users', 'sm'),
              end: () => {
                const projectId = projectIdOf(subject())
                return projectId ? teamSummary(store.teams(projectId)) : ''
              },
              onClick: () => {
                team.clearSelection()
                ctx.get(panel)?.show('team')
              },
            },
            'Team Leads',
          ),
      }),
    )

    ctx.watch(threadView, found =>
      found?.place(thread => {
        const agent = store.find(thread)
        if (!agent) return undefined
        const name = ctx.projects.get(agent.projectId)?.name ?? agent.name
        return { route: { kind: projectRoute, id: agent.projectId }, title: name }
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
