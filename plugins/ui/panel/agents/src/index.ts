import type { AgentRole } from '@sand/agents/contract'
import { wire } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import { toastsOf } from '@sand/toasts/contract'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { agents } from '@sand/web-client/contract'
import { derive, dynamicChild } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { agentsStore } from './store'
import { agentsPanel } from './view'

const supportsInternal = (role: AgentRole | undefined) => role === 'bot' || role === 'project'

export default definePlugin({
  name: 'panel-agents',
  description: "The side panel's Agents tab: lists internal and sub-agents for a bot or project",
  inject: { panel, kit, wire, shell, agents },
  apply(ctx) {
    const store = agentsStore(ctx)
    const toasts = toastsOf(ctx)

    const render = (subject: () => Subject) =>
      dynamicChild(
        derive(() => `${subject().session}:${store.role(subject().session) ?? ''}`),
        () => {
          const current = subject()
          return agentsPanel({
            kit: ctx.kit,
            shell: ctx.shell,
            store,
            toasts,
            parentId: current.session,
            canCreate: supportsInternal(store.role(current.session)),
          })
        },
      )

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'agents',
        label: 'Agents',
        icon: 'users',
        order: 10,
        shows: subject => !subject.draft && (supportsInternal(store.role(subject.session)) || store.childCount(subject.session) > 0),
        render,
      }),
    )
  },
})
