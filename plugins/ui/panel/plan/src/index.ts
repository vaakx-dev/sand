import { planChangeWire, planEdit, planLimit, planRead } from '@sand/agent-plan/contract'
import { wire } from '@sand/devices-contract'
import { markdown } from '@sand/markdown/contract'
import { panel } from '@sand/panel/contract'
import { wireValues } from '@sand/reactive'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { div } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'

export default definePlugin({
  name: 'panel-plan',
  description: "The side panel's plan tab: an agent's plan, live, with its thread links showing each thread's state, and editable",
  inject: { panel, kit, markdown, wire },
  apply(ctx) {
    const plans = wireValues(ctx, ctx.wire, {
      key: (agent: string) => agent,
      read: agent => ctx.wire.call(planRead, { agent }),
      change: planChangeWire,
      changed: payload => payload,
    })
    const render = (subject: () => Subject) => {
      const agent = subject().session
      return div(
        { class: 'p-4' },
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
    }

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'plan',
        label: 'Plan',
        icon: 'list-checks',
        order: 5,
        shows: subject => !subject.draft && (subject.owner === 'bot' || subject.owner === 'project' || subject.owner === 'thread'),
        render,
      }),
    )
  },
})
