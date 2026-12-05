import { wire } from '@sand/devices-contract'
import { featureState, type FeatureState } from '@sand/features/contract'
import { panel } from '@sand/panel/contract'
import { pulse } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { threadChange, threads, threadsChange } from '@sand/web-client/contract'
import { derive, dynamicChild, sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { projectMemoryPanel } from './contract'
import { projectMemories, toCheckOf } from './store'
import { memoryPage, memoryPanel } from './view'

export default definePlugin({
  name: 'panel-memory',
  description:
    'Unified typed memory UI for projects: shown in the right sidebar for project chats and leads, and provided as a service for the Project screen Memory tab',
  inject: { panel, kit, wire, threads },
  apply(ctx) {
    const threadInfo = pulse(ctx, [threadsChange])
    ctx.on(threadChange, threadInfo.schedule)
    const features = sig<FeatureState | undefined>(undefined)
    ctx.watch(featureState, found => features.set(found))
    const remembering = () => features.get()?.on('memory') !== false
    const memories = projectMemories(ctx)
    const toasts = toastsOf(ctx)

    const projectOf = ({ owner, session, projects }: Subject): string | undefined => {
      if (owner === 'bot') return undefined
      threadInfo.version.get()
      return ctx.threads.get(session)?.info.project ?? projects?.picked.id ?? undefined
    }

    const parts = (project: string) => ({ kit: ctx.kit, memories, toasts, project })

    const renderSidebar = (subject: () => Subject) =>
      dynamicChild(
        derive(() => projectOf(subject())),
        project => (project ? memoryPanel(parts(project)) : null),
      )

    ctx.provide(projectMemoryPanel, {
      render: project => memoryPage(parts(project)),
      health: memories.health,
      toCheck: project => toCheckOf(memories.health(project)),
    })

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'memory',
        label: 'Memory',
        icon: 'brain',
        order: 7,
        shows: subject => remembering() && projectOf(subject) !== undefined,
        render: renderSidebar,
      }),
    )
  },
})
