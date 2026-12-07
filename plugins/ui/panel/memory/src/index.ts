import { wire } from '@sand/devices-contract'
import { featureState, type FeatureState } from '@sand/features/contract'
import { hasMemory } from '@sand/memory/contract'
import { panel } from '@sand/panel/contract'
import { toastsOf } from '@sand/toasts/contract'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { derive, dynamicChild, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { agentMemories } from './store'
import { memoryPanel } from './view'

export default definePlugin({
  name: 'panel-memory',
  description: 'Private per-agent Note memory UI shown in the right panel for bots, projects, and internal agents',
  inject: { panel, kit, wire },
  apply(ctx) {
    const features = sig<FeatureState | undefined>(undefined)
    ctx.watch(featureState, found => features.set(found))
    const remembering = () => features.get()?.on('memory') !== false
    const memories = agentMemories(ctx)
    const toasts = toastsOf(ctx)

    const agentOf = ({ session, draft }: Subject): string | undefined => {
      if (draft) return undefined
      const role = memories.role(session)
      return role && hasMemory(role) ? session : undefined
    }

    const renderSidebar = (subject: () => Subject) =>
      dynamicChild(
        derive(() => agentOf(subject())),
        agentId => (agentId ? memoryPanel({ kit: ctx.kit, memories, toasts, agentId }) : null),
      )

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'memory',
        label: 'Memory',
        icon: 'brain',
        order: 7,
        shows: subject => remembering() && agentOf(subject) !== undefined,
        render: renderSidebar,
      }),
    )
  },
})
