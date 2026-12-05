import type { BotAutomation, BotAutomationSource, BotPatch, BotProfileSection, BotSummary } from '@sand/bots/contract'
import type { ThreadView } from '@sand/chat/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { ProjectGroup, ProjectShown, Thread } from '@sand/web-client/contract'
import type { Derive } from '@vaakx-dev/vrui'
import type { BotsContext } from './context'
import type { Memories } from './memory/store'
import type { Registry } from './registry'
import type { BotStore } from './store'

export type BotView = 'team' | 'memory' | 'jobs' | 'chat' | 'watches'

export interface Parts {
  ctx: BotsContext
  store: BotStore
  memory: Memories
  toasts: Toasts
  projects: Derive<ProjectGroup[]>
  shown(project: string): ProjectShown
  advanced: Derive<boolean>
  remembering: Derive<boolean>
  threadView: Derive<ThreadView | undefined>
  chat(bot: string): Thread | undefined
  team(lead: string): BotSummary[]
  sections: Registry<BotProfileSection>
  automationSources: Registry<BotAutomationSource>
  open(bot: string, view?: BotView): void
  showJob(bot: string, job: string): void
  profile(bot: string): void
  create(): void
  createMember(lead: string): void
}

export const automationsOf = (parts: Parts, bot: string): BotAutomation[] => parts.automationSources.items.get().flatMap(source => source.list(bot))

export const saveBot = (parts: Parts, bot: string) => (patch: BotPatch) => void parts.toasts.attempt('Couldn’t save the bot', () => parts.store.update(bot, patch))

export const projectName = (parts: Parts, project: string) => parts.shown(project).name

export const projectNames = (parts: Parts, list: string[]) => list.map(project => projectName(parts, project)).join(', ')
