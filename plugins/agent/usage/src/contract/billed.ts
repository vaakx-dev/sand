import type { Billing, LLM, UsageRecord } from '@sand/accounts/contract'
import { costOf } from '../records'
import { identityResolver } from '../summary/identity'

export const isBilled = (billing: Billing) => billing === 'api' || billing === 'credits'

export const billingReader = (llm?: LLM) => {
  const identify = identityResolver(llm)
  const prices = new Map<string, ReturnType<NonNullable<LLM['price']>>>()
  return ({ model = 'unknown', usage, ...tags }: UsageRecord) => {
    if (!prices.has(model)) prices.set(model, llm?.price?.(model))
    const price = prices.get(model)
    return price && isBilled(identify({ ...tags, model }).billing) ? costOf(usage, price) : 0
  }
}

export const billedCost = (records: UsageRecord[], llm?: LLM) => {
  const read = billingReader(llm)
  let cost = 0
  for (const record of records) cost += read(record)
  return cost
}
