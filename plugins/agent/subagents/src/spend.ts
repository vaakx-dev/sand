import type { Usage } from '@sand/accounts/contract'
import { agents, stopsWork } from '@sand/agents/contract'
import { turnClose } from '@sand/engine/contract'
import type { Context } from 'drydock'
import type { Meta } from './meta'

interface AttributedUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  turns: number
}

interface SpendTracker {
  usageOf(parentId: string): AttributedUsage
  checkBudget(parentId: string): void
  record(childId: string, usage: Usage): void
}

const EMPTY_USAGE: AttributedUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 }

function addUsage(base: AttributedUsage, usage: Usage): AttributedUsage {
  return {
    input: base.input + usage.input,
    output: base.output + usage.output,
    cacheRead: base.cacheRead + usage.cacheRead,
    cacheWrite: base.cacheWrite + usage.cacheWrite,
    turns: base.turns + 1,
  }
}

function createSpendTracker(ctx: Context, meta: Meta): SpendTracker {
  const byParent = new Map<string, AttributedUsage>()

  const record = (childId: string, usage: Usage) => {
    const attribution = meta.childById(childId)
    if (!attribution) return
    for (const ancestorId of attribution.ancestors) {
      const current = byParent.get(ancestorId) ?? EMPTY_USAGE
      byParent.set(ancestorId, addUsage(current, usage))
    }
  }

  ctx.on(turnClose, (conversation, result) => {
    const attribution = meta.child(conversation)
    if (!attribution) return
    meta.setChild(conversation.id, attribution)
    record(conversation.id, result.usage)
  })

  return {
    usageOf: parentId => byParent.get(parentId) ?? EMPTY_USAGE,
    checkBudget(parentId) {
      const parent = ctx.get(agents)?.get(parentId)
      if (!parent) return
      if (parent.paused || stopsWork(parent)) throw new Error(`Parent agent "${parent.name}" is ${parent.hold ?? 'paused'} and cannot start child agents`)
      if (parent.budget !== null && parent.spent >= parent.budget) {
        throw new Error(`Parent agent "${parent.name}" has reached its budget (${parent.budget})`)
      }
    },
    record,
  }
}

export { createSpendTracker }
export type { AttributedUsage, SpendTracker }
