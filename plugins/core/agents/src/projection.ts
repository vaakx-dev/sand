import { grouped } from '@sand/util'
import { type AgentChildSummary, type ChildPage, RECENT_CHILDREN_LIMIT } from './contract'
import { activeActivityTime, compareChildrenBy, isActiveChild, recentActivityTime } from './rules'

const activeOrder = compareChildrenBy(activeActivityTime)
const recentOrder = compareChildrenBy(recentActivityTime)

class OrderedChildren {
  private active: AgentChildSummary[] = []
  private recent: AgentChildSummary[] = []

  get size() {
    return this.active.length + this.recent.length
  }

  change(child: AgentChildSummary, remove: boolean) {
    const active = isActiveChild(child)
    const items = active ? this.active : this.recent
    const compare = active ? activeOrder : recentOrder
    let low = 0
    let high = items.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (compare(items[mid]!, child) < 0) low = mid + 1
      else high = mid
    }
    if (remove) items.splice(low, 1)
    else items.splice(low, 0, child)
  }

  page({ cursor, limit = this.size }: ChildPage) {
    const start = cursor ? this.recent.findIndex(child => child.id === cursor) + 1 : 0
    const recent = this.recent.slice(start, start + limit)
    return start ? recent : [...this.active, ...recent]
  }

  snapshot() {
    return {
      activeChildren: this.active.slice(),
      recentChildren: this.recent.slice(0, RECENT_CHILDREN_LIMIT),
      childCount: this.size,
    }
  }
}

export class ChildIndex {
  private children = new Map<string, AgentChildSummary>()
  private parents = new Map<string, OrderedChildren>()

  replace(id: string, child?: AgentChildSummary) {
    const before = this.children.get(id)
    if (before) {
      const siblings = this.parents.get(before.parent)!
      siblings.change(before, true)
      if (!siblings.size) this.parents.delete(before.parent)
    }
    if (!child) {
      this.children.delete(id)
      return
    }
    this.children.set(id, child)
    grouped(this.parents, child.parent, () => new OrderedChildren()).change(child, false)
  }

  page(id: string, page: ChildPage) {
    return this.parents.get(id)?.page(page) ?? []
  }

  snapshot(id: string) {
    return this.parents.get(id)?.snapshot() ?? { activeChildren: [], recentChildren: [], childCount: 0 }
  }
}

export class FamilyIndex<T extends { id: string; parent: string; started: number }> {
  private items = new Map<string, T>()
  private paths = new Map<string, string[]>()
  private earliest = new Map<string, T>()
  private byRoot = new Map<string, Map<string, T>>()

  constructor(private path: (parent: string) => string[]) {}

  get(id: string) {
    return this.items.get(id)
  }

  count(id: string) {
    return this.byRoot.get(id)?.size ?? 0
  }

  since(id: string) {
    return this.earliest.get(id)?.started
  }

  private track(root: string, item: T) {
    const first = this.earliest.get(root)
    if (!first || item.started < first.started) this.earliest.set(root, item)
  }

  under(id: string) {
    return [...(this.byRoot.get(id)?.values() ?? [])]
  }

  delete(id: string) {
    for (const root of this.paths.get(id) ?? []) {
      const bucket = this.byRoot.get(root)!
      bucket.delete(id)
      if (this.earliest.get(root)?.id === id) {
        this.earliest.delete(root)
        for (const other of bucket.values()) this.track(root, other)
      }
      if (!bucket.size) this.byRoot.delete(root)
    }
    this.paths.delete(id)
    this.items.delete(id)
  }

  set(item: T) {
    this.delete(item.id)
    const path = this.path(item.parent)
    this.paths.set(item.id, path)
    this.items.set(item.id, item)
    for (const root of path) {
      grouped(this.byRoot, root, () => new Map()).set(item.id, item)
      this.track(root, item)
    }
  }

  reindex(id: string) {
    for (const item of this.under(id)) this.set(item)
  }

  clear() {
    const roots = [...this.byRoot.keys()]
    this.byRoot.clear()
    this.earliest.clear()
    this.items.clear()
    this.paths.clear()
    return roots
  }
}
