import type { AgentSummary } from '@sand/agents/contract'
import { groupCache, snoozeAction, snoozedUntil } from '@sand/threads-home/contract'
import type { MenuAction, MenuAsk, MenuChoice, ShellGroup, ShellRow } from '@sand/ui-shell/contract'
import { deleteAction, pauseAction, profileAction } from './actions'
import type { Parts } from './parts'
import { activityChips, activityChipsView, agentName, agentRoute, botStatus, faceStateOf, statusLine, waitingLine, workingSince } from './work'

interface Placed {
  row: ShellRow
  color: AgentSummary['color']
  face: ReturnType<typeof faceStateOf>
  detail: string | undefined
  chips: boolean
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

function botsGroups(parts: Parts) {
  let rows = new Map<string, Placed>()
  const reuse = groupCache()
  const action = { label: 'New bot', icon: 'plus', run: () => parts.create() }
  const place = (agent: AgentSummary): Placed => {
    const chat = parts.chat(agent.id)
    const status = botStatus(agent, chat)
    const snoozed = chat && !status ? snoozedUntil(chat) : undefined
    const old = rows.get(agent.id)
    const face = faceStateOf(agent, chat)
    const { id, color } = agent
    const label = agentName(agent)
    const folder = agent.group?.trim() || undefined
    const at = workingSince(agent) ?? agent.last?.at
    const asking = waitingLine(agent)
    const chips = asking ? [] : activityChips(agent)
    const detail = asking ?? (chips.length ? chips.map(chip => chip.label).join(' · ') : statusLine(agent))
    if (old && old.row.status === status && old.snoozed === snoozed && old.face === face && old.detail === detail &&
      old.chips === Boolean(chips.length) && old.row.label === label && old.color === color && old.row.folder === folder && old.row.at === at) return old
    const row: ShellRow = {
      id, label, folder, status, at,
      to: { kind: agentRoute, id },
      menu: () => {
        const current = parts.store.find(id)
        return current ? agentMenu(parts, current) : []
      },
      lead: () => parts.ctx.kit.botFace(id, color, 26, face ? { state: face } : {}),
      detail: detail ? () => chips.length ? activityChipsView(parts.ctx.kit, chips) : detail : undefined,
    }
    return { row, color, face, detail, chips: Boolean(chips.length), snoozed }
  }

  return (): ShellGroup[] => {
    const agents = parts.store.bots()
    const placed = (agents ?? []).map(place)
    rows = new Map(placed.map(entry => [entry.row.id, entry]))
    const shown = placed.filter(entry => !entry.snoozed).map(({ row }) => row)
    const snoozed = placed.filter(entry => entry.snoozed).map(({ row }) => row)

    return reuse([
      {
        id: 'bots',
        label: 'Bots',
        rows: shown,
        action,
        ...(agents && !agents.length && { empty: 'No bots yet.' }),
      },
      ...(snoozed.length ? [{ id: 'bot:snoozed', label: 'Snoozed', fold: 'closed' as const, rows: snoozed }] : []),
    ])
  }
}

export { botsGroups }
