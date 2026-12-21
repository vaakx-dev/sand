import type { ReactNode } from 'react'
import type { AgentSummary } from '@sand/agents/contract'
import { snoozeAction, snoozedUntil } from '@sand/threads-home/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { MenuAction, MenuAsk, MenuChoice, ShellGroup, ShellRow } from '@sand/ui-shell/contract'
import { deleteAction, pauseAction, profileAction } from './actions'
import type { Parts } from './parts'
import { activityChips, activityChipsView, agentName, agentRoute, botStatus, faceStateOf, statusLine, waitingLine, workingSince } from './work'

interface Placed {
  row: ShellRow
  snoozed?: number
}

function named(text: string) {
  return text.trim() || undefined
}

function moveTo(parts: Parts, agent: AgentSummary, group: string | null) {
  return parts.toasts.attempt(`Couldn’t move ${agentName(agent)}`, () => parts.store.update(agent.id, { group }))
}

function newGroupAsk(parts: Parts, agent: AgentSummary): MenuAsk {
  return {
    placeholder: 'Folder name',
    tip: 'Name the new folder',
    submit: 'Move',
    preview: text => named(text) && `Move to “${named(text)}”`,
    run: text => moveTo(parts, agent, text.trim()),
  }
}

function moveChoices(parts: Parts, agent: AgentSummary): MenuChoice[] {
  const groups = parts.store.groups()
  return [
    ...groups.filter(group => group !== agent.group).map(group => ({ id: group, label: group, run: () => moveTo(parts, agent, group) })),
    ...(agent.group ? [{ id: 'none', label: 'No folder', run: () => moveTo(parts, agent, null) }] : []),
  ]
}

function moveAction(parts: Parts, agent: AgentSummary): MenuAction {
  return {
    id: 'move',
    label: 'Move to folder',
    icon: 'folder',
    choices: moveChoices(parts, agent),
    ask: newGroupAsk(parts, agent),
    run: () => {},
  }
}

export function agentMenu(parts: Parts, agent: AgentSummary): MenuAction[] {
  const pending = parts.store.pendingCreate(agent.id)
  if (pending) {
    return [
      ...(pending.error ? [{ id: 'retry', label: 'Retry', icon: 'refresh' as const, run: () => parts.store.retryCreate(agent.id) }] : []),
      { id: 'dismiss', label: 'Dismiss', icon: 'x' as const, danger: true, run: () => parts.store.dismissCreate(agent.id) },
    ]
  }
  const chat = parts.chat(agent.id)
  return [
    profileAction(parts, agent),
    moveAction(parts, agent),
    pauseAction(parts, agent),
    ...(chat ? [snoozeAction(parts.ctx.threads, chat)] : []),
    { id: 'copy-link', label: 'Copy link', icon: 'link', run: () => parts.ctx.kit.copyText(parts.ctx.shell.link({ kind: agentRoute, id: agent.id })) },
    deleteAction(parts, agent.id, agentName(agent)),
  ]
}

function rowDetail(kit: Kit, agent: AgentSummary): (() => ReactNode) | undefined {
  const asking = waitingLine(agent)
  if (asking) return () => asking
  const chips = activityChips(agent)
  if (chips.length) return () => activityChipsView(kit, chips)
  const fallback = statusLine(agent)
  return fallback ? () => fallback : undefined
}

function rowOf(parts: Parts, agent: AgentSummary): ShellRow {
  const chat = parts.chat(agent.id)
  const at = workingSince(agent) ?? agent.last?.at
  const detail = rowDetail(parts.ctx.kit, agent)
  const status = botStatus(agent, chat)
  const folder = agent.group?.trim() || undefined
  return {
    id: agent.id,
    label: agentName(agent),
    to: { kind: agentRoute, id: agent.id },
    menu: () => agentMenu(parts, agent),
    lead: () => {
      const state = faceStateOf(agent, chat)
      return parts.ctx.kit.botFace(agent.id, agent.color, 26, state ? { state } : {})
    },
    ...(folder && { folder }),
    ...(status && { status }),
    ...(detail && { detail }),
    ...(at !== undefined && { at }),
  }
}

function botsGroups(parts: Parts) {
  const rows = new WeakMap<AgentSummary, Placed>()
  const place = (agent: AgentSummary): Placed => {
    const chat = parts.chat(agent.id)
    const status = botStatus(agent, chat)
    const snoozed = chat && !status ? snoozedUntil(chat) : undefined
    const previous = rows.get(agent)
    if (previous && previous.row.status === status && previous.snoozed === snoozed) return previous
    const entry = { row: rowOf(parts, agent), snoozed }
    rows.set(agent, entry)
    return entry
  }

  return (): ShellGroup[] => {
    const agents = parts.store.bots()
    const placed = (agents ?? []).map(place)
    const shown = placed.filter(entry => !entry.snoozed).map(({ row }) => row)
    const snoozed = placed.filter(entry => entry.snoozed).map(({ row }) => row)

    return [
      {
        id: 'bots',
        label: 'Bots',
        rows: shown,
        action: { label: 'New bot', icon: 'plus', run: () => parts.create() },
        ...(agents && !agents.length && { empty: 'No bots yet.' }),
      },
      ...(snoozed.length ? [{ id: 'bot:snoozed', label: 'Snoozed', fold: 'closed' as const, rows: snoozed }] : []),
    ]
  }
}

export { botsGroups }
