import { botRoute, botViews } from '@sand/bots/contract'
import { pcsChange, wireHello, type Pcs, type Wire } from '@sand/devices-contract'
import { shell, type Route, type ShellGroup, type ShellRow } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import { sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import {
  helloNeedsYou,
  isUserVisibleEscalation,
  needsYouChangeWire,
  needsYouDismiss,
  type EscalationReason,
  type NeedsYouItem,
  type TopLevelAgentRef,
} from '../contract'

interface NeedsYouContext {
  wire: Wire
  pcs: Pcs
  get: Context['get']
  on: Context['on']
  effect: Context['effect']
}

interface NeedsYouStore {
  items(): NeedsYouItem[]
  dismiss(item: NeedsYouItem): Promise<boolean>
}

const REASON_LABELS: Record<EscalationReason, string> = {
  secret: 'Needs a secret',
  question: 'Has a question',
  permission: 'Needs permission',
  escalation: 'Needs your attention',
}

function agentRoute({ agentId, role }: TopLevelAgentRef): Route {
  if (role === 'thread') return { kind: threadRouteKind, id: agentId }
  return { kind: botRoute, id: agentId }
}

function openAgent(ctx: Pick<Context, 'get'>, target: TopLevelAgentRef) {
  if (target.role === 'thread') {
    ctx.get(shell)?.open({ kind: threadRouteKind, id: target.agentId })
    return
  }
  const bots = ctx.get(botViews)
  if (bots) {
    bots.open(target.agentId)
    return
  }
  ctx.get(shell)?.open({ kind: botRoute, id: target.agentId })
}

function visibleItems(items: NeedsYouItem[]): NeedsYouItem[] {
  return items.filter(item => isUserVisibleEscalation(item.role))
}

function mergeItems(byDevice: Map<string, NeedsYouItem[]>): NeedsYouItem[] {
  const merged = new Map<string, NeedsYouItem>()
  for (const [device, items] of byDevice) {
    for (const item of visibleItems(items)) {
      merged.set(item.id, item.pc ? item : { ...item, pc: device })
    }
  }
  return [...merged.values()].sort((first, second) => second.at - first.at)
}

function needsYouStore(ctx: NeedsYouContext): NeedsYouStore {
  const byDevice = new Map<string, NeedsYouItem[]>()
  const version = sig(0)

  function bump() {
    version.update(count => count + 1)
  }

  function keep(device: string, items: NeedsYouItem[]) {
    byDevice.set(device, visibleItems(items))
    bump()
  }

  function readHello() {
    const known = new Set<string>()
    const home = ctx.pcs.here().id
    const homeItems = ctx.wire.hello(helloNeedsYou)
    if (homeItems) {
      byDevice.set(home, visibleItems(homeItems))
      known.add(home)
    }
    for (const pc of ctx.pcs.list()) {
      known.add(pc.id)
      const items = ctx.wire.hello(helloNeedsYou, pc.id)
      if (items) byDevice.set(pc.id, visibleItems(items))
    }
    for (const device of byDevice.keys()) {
      if (!known.has(device)) byDevice.delete(device)
    }
    bump()
  }

  readHello()
  ctx.on(wireHello, readHello)
  ctx.on(pcsChange, readHello)
  ctx.effect(() => ctx.wire.on(needsYouChangeWire, (items, device) => keep(device, items), { from: 'all' }))

  return {
    items() {
      version.get()
      return mergeItems(byDevice)
    },
    async dismiss(item) {
      return ctx.wire.call(needsYouDismiss, { id: item.id }, item.pc)
    },
  }
}

function detailText(item: NeedsYouItem): string {
  const text = item.text.trim()
  return text || REASON_LABELS[item.reason]
}

function rowOf(ctx: Pick<NeedsYouContext, 'pcs'>, store: NeedsYouStore, item: NeedsYouItem): ShellRow {
  const place = item.pc && ctx.pcs.list().length > 1 ? { label: ctx.pcs.name(item.pc) } : undefined
  return {
    id: item.id,
    label: item.title,
    to: agentRoute(item),
    status: 'waiting',
    at: item.at,
    detail: () => detailText(item),
    ...(place && { place }),
    menu: () => [
      {
        id: 'dismiss',
        label: 'Dismiss',
        icon: 'x',
        run: () => store.dismiss(item),
      },
    ],
  }
}

function needsYouGroups(ctx: Pick<NeedsYouContext, 'pcs'>, store: NeedsYouStore): ShellGroup[] {
  const items = store.items()
  if (!items.length) return []
  return [
    {
      id: 'needs-you',
      label: 'Needs you',
      fold: 'open',
      rows: items.map(item => rowOf(ctx, store, item)),
    },
  ]
}

export { agentRoute, needsYouGroups, needsYouStore, openAgent, type NeedsYouStore }
