import type { AgentHold, AgentSummary } from '@sand/agents/contract'
import type { Composer } from '@sand/composer/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, effect, untrack } from '@vaakx-dev/vrui'

interface HoldParts {
  agent: () => AgentSummary | undefined
  resume(): void
  profile(): void
}

interface Hold {
  text(agent: AgentSummary): string
  action: string
  run(parts: HoldParts): void
}

const DAY_MS = 86_400_000

function whenText(at: number) {
  return at - Date.now() < DAY_MS
    ? new Date(at).toLocaleTimeString(undefined, { timeStyle: 'short' })
    : new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
}

const HOLDS: Record<AgentHold, Hold> = {
  paused: { text: () => 'Paused. Messages wait until you resume it.', action: 'Resume', run: parts => parts.resume() },
  limit: {
    text: ({ limit }) => (limit ? `${limit.reason}. Messages wait until ${whenText(limit.until)} or a higher limit.` : ''),
    action: 'Profile',
    run: parts => parts.profile(),
  },
}

function holdBanner({ banner, secondaryAction }: Kit, parts: HoldParts, { text, action, run }: Hold) {
  return banner({
    icon: 'snooze',
    title: () => {
      const agent = parts.agent()
      return agent ? text(agent) : ''
    },
    actions: [secondaryAction({ size: 'sm', onClick: () => run(parts) }, action)],
  })
}

function holdSlot(kit: Kit, parts: HoldParts, composer: Composer) {
  const hold = derive(() => parts.agent()?.hold)
  return effect(() => {
    const kind = hold.get()
    return kind ? untrack(() => composer.slot('banner', () => holdBanner(kit, parts, HOLDS[kind]))) : undefined
  })
}

export { holdSlot, type HoldParts }
