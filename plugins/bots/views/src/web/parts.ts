import type { BotAutomation, BotAutomationSource, BotPatch, BotProfileSection } from '@sand/bots/contract'
import type { ThreadView } from '@sand/chat/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Thread } from '@sand/web-client/contract'
import type { Derive } from '@vaakx-dev/vrui'
import type { BotsContext } from './context'
import type { Registry } from './registry'
import type { BotStore } from './store'

export type BotView = 'memory' | 'jobs' | 'chat' | 'watches'

export interface Parts {
  ctx: BotsContext
  store: BotStore
  toasts: Toasts
  advanced: Derive<boolean>
  remembering: Derive<boolean>
  threadView: Derive<ThreadView | undefined>
  chat(bot: string): Thread | undefined
  sections: Registry<BotProfileSection>
  automationSources: Registry<BotAutomationSource>
  open(bot: string, view?: BotView): void
  showJob(bot: string, job: string): void
  profile(bot: string): void
  create(): void
}

export const automationsOf = (parts: Parts, bot: string): BotAutomation[] => parts.automationSources.items.get().flatMap(source => source.list(bot))

export const saveBot = (parts: Parts, bot: string) => (patch: BotPatch) => void parts.toasts.attempt('Couldn’t save the bot', () => parts.store.update(bot, patch))
