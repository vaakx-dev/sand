import { MAX_AGENT_HOPS } from './contract'

class HopGuard {
  private readonly chains = new Map<string, string[]>()
  private readonly maxHops: number

  constructor(maxHops = MAX_AGENT_HOPS) {
    this.maxHops = maxHops
  }

  enter(targetId: string, fromId?: string): string[] {
    if (!fromId) {
      this.chains.delete(targetId)
      return [targetId]
    }
    const chain = this.chains.get(fromId) ?? [fromId]
    if (chain.includes(targetId)) {
      throw new Error(`Agent message cycle detected: ${[...chain, targetId].join(' -> ')}`)
    }
    if (chain.length >= this.maxHops) {
      throw new Error(`Agent message hop limit (${this.maxHops}) exceeded: ${[...chain, targetId].join(' -> ')}`)
    }
    const next = [...chain, targetId]
    this.chains.set(targetId, next)
    return next
  }

  clear(agentId: string): void {
    this.chains.delete(agentId)
  }

  chainOf(agentId: string): readonly string[] | undefined {
    return this.chains.get(agentId)
  }
}

export { HopGuard }
