import { planChangeWire, planEdit, planLimit, planRead } from '@sand/agent-plan/contract'
import { wire } from '@sand/devices-contract'
import { markdown } from '@sand/markdown/contract'
import { panel } from '@sand/panel/contract'
import { wireValues } from '@sand/reactive'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { byOrder } from '@sand/util'
import { derive, div, list, show, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { commandsOf } from './commands'
import { tasksPanel, type TasksSection } from './contract'

const hasPlan = ({ owner }: Subject) => owner === 'bot' || owner === 'project' || owner === 'thread'

export default definePlugin({
  name: 'panel-plan',
  description: "The Details panel's Tasks tab: an agent's plan, background commands, dev servers and schedules",
  inject: { panel, kit, markdown, wire },
  apply(ctx) {
    const sections = sig<TasksSection[]>([])
    const commands = commandsOf(ctx, ctx.kit)
    const plans = wireValues(ctx, ctx.wire, {
      key: (agent: string) => agent,
      read: agent => ctx.wire.call(planRead, { agent }),
      change: planChangeWire,
      changed: payload => payload,
    })

    const shownSections = (subject: Subject) => sections.get().filter(section => section.shows(subject)).toSorted(byOrder)

    const planView = (agent: string) =>
      ctx.kit.pageSection(
        { title: 'Plan' },
        ctx.kit.editable({
          text: () => plans(agent),
          view: plan => div(...ctx.markdown.nodes(plan, { size: 'compact' })),
          empty: 'No plan yet.',
          save: plan => ctx.wire.call(planEdit, { agent, text: plan }),
          rows: 16,
          maxLength: planLimit,
          placeholder: 'What this agent is working on and what comes next',
        }),
      )

    const render = (subject: () => Subject) => {
      const activeSections = derive(() => shownSections(subject()))
      return div(
        { class: 'flex min-w-0 flex-col gap-5 p-4' },
        show(
          () => hasPlan(subject()),
          () => planView(subject().session),
        ),
        show(
          () => commands.shows(subject()),
          () => commands.render(subject),
        ),
        list(
          activeSections,
          section => section.id,
          section => section.get().render(subject),
          div({ class: 'flex min-w-0 flex-col gap-5', hidden: () => !activeSections.get().length }),
        ),
      )
    }

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'plan',
        label: 'Tasks',
        icon: 'list-checks',
        order: 20,
        shows: subject => !subject.draft && (hasPlan(subject) || commands.shows(subject) || shownSections(subject).length > 0),
        render,
      }),
    )

    ctx.provide(tasksPanel, {
      section(section) {
        sections.update(all => [...all, section])
        return () => sections.update(all => all.filter(other => other !== section))
      },
    })
  },
})
