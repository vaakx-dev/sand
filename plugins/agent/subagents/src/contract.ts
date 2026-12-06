import type { Effort } from '@sand/accounts/contract'
import { service } from 'drydock'
import { type Does, roleOf } from './does'
import type { ChildAttribution } from './meta'
import type { AttributedUsage, SpendTracker } from './spend'

interface AgentDefinition {
  name: string
  description: string
  prompt?: string
  tools?: string[]
  model?: string
  effort?: Effort
  does?: Does
}

const spendTracker = service<SpendTracker>('subagents.spend')

export { roleOf, spendTracker }
export type { AgentDefinition, AttributedUsage, ChildAttribution, Does, SpendTracker }
