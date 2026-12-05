import type { ProjectAgentSummary } from '@sand/projects/contract'
import { joinDisposers } from '@sand/util'
import { derive, div, dynamicChild, effect, untrack } from '@vaakx-dev/vrui'
import { toggleAgentPause, type Parts } from './parts'

interface AgentChatProps {
  parts: Parts
  id: string
  agent: () => ProjectAgentSummary | undefined
  shown: () => boolean
  empty: () => string
}

const DAY_MS = 86_400_000

const whenText = (at: number) =>
  at - Date.now() < DAY_MS
    ? new Date(at).toLocaleTimeString(undefined, { timeStyle: 'short' })
    : new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

const holdSlot = ({ parts, agent }: AgentChatProps) => {
  const { kit, composer } = parts.ctx
  const state = derive(() => {
    const current = agent()
    if (!current) return undefined
    if (current.paused) return 'paused' as const
    if (current.status === 'limited' && current.limit) return 'limited' as const
    return undefined
  })

  return effect(() => {
    const shown = state.get()
    if (!shown) return undefined
    return untrack(() =>
      composer.slot('banner', () => {
        if (shown === 'paused') {
          return kit.banner({
            icon: 'snooze',
            title: 'Paused. Messages wait until you resume it.',
            actions: [
              kit.secondaryAction(
                {
                  size: 'sm',
                  onClick: () => {
                    const current = agent()
                    if (current) void toggleAgentPause(parts, current)
                  },
                },
                'Resume',
              ),
            ],
          })
        }
        return kit.banner({
          icon: 'snooze',
          title: () => {
            const limit = agent()?.limit
            return limit ? `${limit.reason}. Messages wait until ${whenText(limit.until)} or a higher budget.` : 'At budget limit.'
          },
          actions: [
            kit.secondaryAction(
              {
                size: 'sm',
                onClick: () => {
                  const current = agent()
                  if (current) parts.openTeamSheet(current.projectId, current)
                },
              },
              'Edit budget',
            ),
          ],
        })
      }),
    )
  })
}

const composerExtras = (props: AgentChatProps) =>
  joinDisposers(
    props.parts.ctx.composer.placeholder(() => {
      const name = props.agent()?.name
      return name ? `Message ${name}` : 'Message project lead'
    }),
    holdSlot(props),
  )

const agentChatView = (props: AgentChatProps) => {
  const shown = derive(props.shown)
  effect(() => (shown.get() ? untrack(() => composerExtras(props)) : undefined))
  const look = { empty: () => props.parts.ctx.kit.emptyState({ text: props.empty }) }
  return div(
    { class: 'flex min-h-0 min-w-0 flex-1 flex-col' },
    dynamicChild(props.parts.threadView, found => found?.render(props.id, look) ?? null),
  )
}

export { agentChatView, type AgentChatProps }
