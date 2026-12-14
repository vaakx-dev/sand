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

export default definePlugin({
  name: 'panel-agents',
  description: "The side panel's Agents tab: lists subagents for a thread or bot",
  inject: { panel, kit, wire, shell, agents },
  apply(ctx) {
    const store = agentsStore(ctx)
    const toasts = toastsOf(ctx)

    const render = (subject: () => Subject) =>
      dynamicChild(
        derive(() => subject().session),
        parentId =>
          agentsPanel({
            kit: ctx.kit,
            shell: ctx.shell,
            store,
            toasts,
            parentId,
          }),
      )

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'agents',
        label: 'Agents',
        icon: 'users',
        order: 10,
        shows: subject => !subject.draft && store.childCount(subject.session) > 0,
        render,
      }),
    )
  },
})
