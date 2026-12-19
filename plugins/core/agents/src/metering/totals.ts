import type { LLM } from '@sand/accounts/contract'
import { type Charge, estimateOf, RECENT_TURNS } from './meter'

class Marks {
  private marks: { at: number; total: number }[] = []

  add(at: number, amount: number) {
    let index = this.marks.length
    while (index && this.marks[index - 1]!.at > at) this.marks[--index]!.total += amount
    const previous = this.marks[index - 1]
    if (previous?.at === at) previous.total += amount
    else this.marks.splice(index, 0, { at, total: (previous?.total ?? 0) + amount })
  }

  clearsAt(cap: number, span: number, now: number) {
    const target = (this.marks.at(-1)?.total ?? 0) - cap
    if (target < 0) return undefined
    let low = 0
    let high = this.marks.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (this.marks[mid]!.total > target) high = mid
      else low = mid + 1
    }
    const until = this.marks[low]!.at + span
    return until > now ? until : undefined
  }
}

export class Totals {
  spent = 0
  spentOwn = 0
  private readonly turns = new Marks()
  private readonly tokens = new Marks()
  private readonly lastStep = new Map<string, number>()
  private readonly models = new Map<string | undefined, { turns: Map<string, Charge>; recent: Charge[] }>()
  private latest?: Charge

  constructor(private id: string, private month: number, private cutoff: number) {}

  add(charge: Charge, own: boolean) {
    if (charge.at >= this.month) this.spent += charge.cost
    if (charge.at > this.cutoff) {
      this.tokens.add(charge.at, charge.tokens)
      const previous = this.lastStep.get(charge.turn)
      if (previous === undefined || charge.at > previous) {
        if (previous !== undefined) this.turns.add(previous, -1)
        this.turns.add(charge.at, 1)
        this.lastStep.set(charge.turn, charge.at)
      }
    }
    if (!own || charge.session !== this.id) return
    if (charge.at >= this.month) this.spentOwn += charge.cost
    if (!this.latest || charge.at > this.latest.at) this.latest = charge
    const model = charge.record.model
    let stats = this.models.get(model)
    if (!stats) {
      stats = { turns: new Map(), recent: [] }
      this.models.set(model, stats)
    }
    let turn = stats.turns.get(charge.turn)
    if (!turn) {
      turn = { ...charge }
      stats.turns.set(charge.turn, turn)
    } else {
      turn.at = Math.max(turn.at, charge.at)
      turn.cost += charge.cost
    }
    if (!stats.recent.includes(turn)) stats.recent.push(turn)
    stats.recent.sort((a, b) => b.at - a.at)
    if (stats.recent.length > RECENT_TURNS) stats.recent.pop()
  }

  clearsAt = (measure: 'turns' | 'tokens', cap: number, span: number, now: number) => this[measure].clearsAt(cap, span, now)

  estimate(model: string | undefined, llm: LLM) {
    return estimateOf(this.models.get(model)?.recent ?? (this.latest ? [this.latest] : []), model, llm)
  }
}
