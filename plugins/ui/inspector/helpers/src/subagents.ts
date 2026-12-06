import {
  agentChangeWire,
  agentDetails,
  agentRemoveWire,
  agentsChangeWire,
  agentStop,
  helloAgents,
  type AgentChildSummary,
  type AgentSummary,
} from '@sand/agents/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { panel } from '@sand/panel/contract'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import { shell, type Row, type Subject } from '@sand/ui-shell/contract'
import { threadRouteKind, threadsChange, type Threads, type Turns } from '@sand/web-client/contract'
import { derive, div, list, show, sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import { helperLine, stopAction, type Line } from './line'
import { childActive, childSections, childStatus, mergeSnapshot, type ChildrenSnapshot } from './listed'

interface SubagentParts {
  kit: Kit
  wire: Wire
  threads: Threads
  turns: Turns
}

const snapshotOf = ({ activeChildren, recentChildren, childCount }: ChildrenSnapshot): ChildrenSnapshot => ({
  activeChildren,
  recentChildren,
  childCount,
})

const subagentsOf = (ctx: Context, { kit, wire, threads, turns }: SubagentParts) => {
  const snapshots = sig(new Map<string, ChildrenSnapshot>())
  const threadsVersion = sig(0)
  const loading = new Set<string>()

  const putAll = (agents: AgentSummary[]) => {
    const next = new Map<string, ChildrenSnapshot>()
    for (const agent of agents) next.set(agent.id, snapshotOf(agent))
    snapshots.set(next)
  }

  const putOne = (agentId: string, snapshot: ChildrenSnapshot) => {
    snapshots.update(current => {
      const next = new Map(current)
      next.set(agentId, snapshotOf(snapshot))
      return next
    })
  }

  const dropOne = (agentId: string) => {
    snapshots.update(current => {
      if (!current.has(agentId)) return current
      const next = new Map(current)
      next.delete(agentId)
      return next
    })
  }

  const syncFromHello = () => {
    const found = wire.hello(helloAgents)
    if (found) putAll(found)
  }

  const fetchDetails = (agentId: string) => {
    if (!wire.ready() || loading.has(agentId)) return
    loading.add(agentId)
    void wire.call(agentDetails, { agentId }).then(
      found => {
        loading.delete(agentId)
        if (found) putOne(agentId, found)
      },
      error => {
        loading.delete(agentId)
        ctx.report(error)
      },
    )
  }

  syncFromHello()
  ctx.on(wireHello, () => {
    loading.clear()
    syncFromHello()
  })
  ctx.on(threadsChange, () => threadsVersion.update(version => version + 1))
  ctx.effect(() => wire.on(agentsChangeWire, putAll))
  ctx.effect(() => wire.on(agentChangeWire, agent => putOne(agent.id, agent)))
  ctx.effect(() => wire.on(agentRemoveWire, dropOne))

  const unifiedChildIds = (agentId: string) => {
    const found = snapshots.get().get(agentId)
    return new Set([...(found?.activeChildren.map(child => child.id) ?? []), ...(found?.recentChildren.map(child => child.id) ?? [])])
  }

  const sectionsFor = (agentId: string) => {
    threadsVersion.get()
    const found = snapshots.get().get(agentId)
    if (!found) fetchDetails(agentId)
    return childSections(mergeSnapshot(agentId, found, threads.children(agentId)))
  }

  const openPanel = () => ctx.get(panel)?.show('agents')

  const openChild = (child: AgentChildSummary) => ctx.get(shell)?.open({ kind: threadRouteKind, id: child.id })

  const rowOf = (child: AgentChildSummary): Row => ({
    id: child.id,
    label: child.name,
    ...(child.role === 'internal' && {
      lead: () => kit.botFace(child.id, child.color, 16),
      end: 'Internal',
    }),
    status: childStatus(child),
    at: child.finishedAt ?? child.updated,
  })

  const stopChild = (child: AgentChildSummary) => {
    if (unifiedChildIds(child.parent).has(child.id)) {
      void wire.call(agentStop, { agentId: child.id })
      return
    }
    void turns.stop(child.id)
  }

  const menuOf = (child: AgentChildSummary): MenuSpec => ({
    title: child.name,
    actions: [
      { id: 'copy-id', group: 'copy', label: 'Copy ID', icon: 'copy', run: () => kit.copyText(child.id) },
      ...(childActive(child) ? [stopAction(() => stopChild(child))] : []),
    ],
  })

  const lineOf = (current: () => AgentChildSummary): Line => ({
    row: () => rowOf(current()),
    menu: () => menuOf(current()),
    open: () => openChild(current()),
  })

  const render = (subject: () => Subject) => {
    const sections = derive(() => sectionsFor(subject().session))
    const active = derive(() => sections.get().active)
    const recent = derive(() => sections.get().recent)
    const total = derive(() => sections.get().total)
    return div(
      { class: 'flex min-w-0 flex-col' },
      show(
        () => active.get().length > 0,
        () =>
          div(
            { class: 'flex min-w-0 flex-col' },
            kit.cardCaption('Agents'),
            list(
              active,
              child => child.id,
              child => helperLine(kit, lineOf(() => child.get())),
              div({ class: 'flex min-w-0 flex-col gap-px' }),
            ),
          ),
      ),
      show(
        () => active.get().length > 0 && recent.get().length > 0,
        () => kit.cardRule(),
      ),
      show(
        () => recent.get().length > 0,
        () =>
          div(
            { class: 'flex min-w-0 flex-col' },
            kit.cardCaption('Recent'),
            list(
              recent,
              child => child.id,
              child => helperLine(kit, lineOf(() => child.get())),
              div({ class: 'flex min-w-0 flex-col gap-px' }),
            ),
          ),
      ),
      show(
        () => total.get() > 0 && Boolean(ctx.get(panel)),
        () =>
          div(
            { class: 'flex min-w-0 flex-col' },
            kit.cardRule(),
            kit.cardItem(
              {
                lead: kit.icon('users', 'sm'),
                end: () => String(total.get()),
                onClick: openPanel,
              },
              'All agents',
            ),
          ),
      ),
    )
  }

  const shows = (subject: Subject) => {
    const { active, recent, total } = sectionsFor(subject.session)
    return active.length > 0 || recent.length > 0 || total > 0
  }

  return { shows, render }
}

export { subagentsOf }
