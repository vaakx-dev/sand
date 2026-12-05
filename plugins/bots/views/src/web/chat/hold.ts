import type { BotHold, BotSummary } from '@sand/bots/contract'
import type { Composer } from '@sand/composer/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, effect, untrack } from '@vaakx-dev/vrui'

export interface HoldParts {
  bot: () => BotSummary | undefined
  resume(): void
  profile(): void
}

interface Hold {
  text(bot: BotSummary): string
  action: string
  run(parts: HoldParts): void
}

const DAY_MS = 86_400_000

const whenText = (at: number) =>
  at - Date.now() < DAY_MS ? new Date(at).toLocaleTimeString(undefined, { timeStyle: 'short' }) : new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

const holds: Record<BotHold, Hold> = {
  paused: { text: () => 'Paused. Messages wait until you resume it.', action: 'Resume', run: parts => parts.resume() },
  limit: {
    text: ({ limit }) => (limit ? `${limit.reason}. Messages wait until ${whenText(limit.until)} or a higher limit.` : ''),
    action: 'Profile',
    run: parts => parts.profile(),
  },
}

const holdBanner = ({ banner, secondaryAction }: Kit, parts: HoldParts, { text, action, run }: Hold) =>
  banner({
    icon: 'snooze',
    title: () => {
      const bot = parts.bot()
      return bot ? text(bot) : ''
    },
    actions: [secondaryAction({ size: 'sm', onClick: () => run(parts) }, action)],
  })

export const holdSlot = (kit: Kit, parts: HoldParts, composer: Composer) => {
  const hold = derive(() => parts.bot()?.hold)
  return effect(() => {
    const shown = hold.get()
    return shown ? untrack(() => composer.slot('banner', () => holdBanner(kit, parts, holds[shown]))) : undefined
  })
}
