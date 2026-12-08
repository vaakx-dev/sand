import type { AgentSummary } from '@sand/agents/contract'
import { snoozeAction, snoozedUntil } from '@sand/threads-home/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { MenuAction, MenuAsk, MenuChoice, ShellGroup, ShellRow } from '@sand/ui-shell/contract'
import type { Child } from '@vaakx-dev/vrui'
import { deleteAction, pauseAction, profileAction, roleActions } from './actions'
import type { Parts } from './parts'
import { activityChips, activityChipsView, agentName, agentRoute, botStatus, faceStateOf, statusLine, waitingLine, workingSince } from './work'

type SectionRole = 'project' | 'bot'

interface Placed {
  agent: AgentSummary
  row: ShellRow
  snoozed?: number
}

interface SectionConfig {
  id: string
  label: string
  singular: string
  empty: string
}

const SECTIONS: Record<SectionRole, SectionConfig> = {
  project: { id: 'projects', label: 'Projects', singular: 'project', empty: 'No projects yet.' },
  bot: { id: 'bots', label: 'Bots', singular: 'bot', empty: 'No bots yet.' },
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

function moveChoices(parts: Parts, agent: AgentSummary, role: SectionRole): MenuChoice[] {
  const groups = parts.store.groups(role)
  return [
    ...groups
      .filter(group => group !== agent.group)
      .map(group => ({ id: group, label: group, run: () => moveTo(parts, agent, group) })),
    ...(agent.group ? [{ id: 'none', label: 'No folder', run: () => moveTo(parts, agent, null) }] : []),
  ]
}

function moveAction(parts: Parts, agent: AgentSummary, role: SectionRole): MenuAction {
  return {
    id: 'move',
    label: 'Move to folder',
    icon: 'folder',
    choices: moveChoices(parts, agent, role),
    ask: newGroupAsk(parts, agent),
    run: () => {},
  }
}

function agentMenu(parts: Parts, agent: AgentSummary, role: SectionRole): MenuAction[] {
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
    moveAction(parts, agent, role),
    ...roleActions(parts, agent),
    pauseAction(parts, agent),
    ...(chat ? [snoozeAction(parts.ctx.threads, chat)] : []),
    deleteAction(parts, agent.id, agentName(agent)),
  ]
}

function rowDetail(kit: Kit, agent: AgentSummary): (() => Child) | undefined {
  const asking = waitingLine(agent)
  if (asking) return () => asking
  const chips = activityChips(agent)
  if (chips.length) return () => activityChipsView(kit, chips)
  const fallback = statusLine(agent)
  return fallback ? () => fallback : undefined
}

function rowOf(parts: Parts, agent: AgentSummary, role: SectionRole): ShellRow {
  const chat = parts.chat(agent.id)
  const at = workingSince(agent) ?? agent.last?.at
  const detail = rowDetail(parts.ctx.kit, agent)
  const status = botStatus(agent, chat)
  const folder = agent.group?.trim() || undefined
  return {
    id: agent.id,
    label: agentName(agent),
    to: { kind: agentRoute, id: agent.id },
    menu: () => agentMenu(parts, agent, role),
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

function placedOf(parts: Parts, agent: AgentSummary, role: SectionRole): Placed {
  const chat = parts.chat(agent.id)
  const row = rowOf(parts, agent, role)
  const snoozed = chat && !row.status ? snoozedUntil(chat) : undefined
  return { agent, row, ...(snoozed && { snoozed }) }
}

function sectionGroups(parts: Parts, role: SectionRole): ShellGroup[] {
  const config = SECTIONS[role]
  const agents = role === 'project' ? parts.store.projects.get() : parts.store.bots.get()
  const placed = (agents ?? []).map(agent => placedOf(parts, agent, role))
  const shown = placed.filter(entry => !entry.snoozed).map(({ row }) => row)
  const snoozed = placed.filter(entry => entry.snoozed).map(({ row }) => row)

  return [
    {
      id: config.id,
      label: config.label,
      rows: shown,
      action: { label: `New ${config.singular}`, icon: 'plus', run: () => parts.create({ role }) },
      ...(agents && !agents.length && { empty: config.empty }),
    },
    ...(snoozed.length ? [{ id: `${role}:snoozed`, label: 'Snoozed', fold: 'closed' as const, rows: snoozed }] : []),
  ]
}

function projectsGroups(parts: Parts): ShellGroup[] {
  return sectionGroups(parts, 'project')
}

function botsGroups(parts: Parts): ShellGroup[] {
  return sectionGroups(parts, 'bot')
}

export { botsGroups, projectsGroups }
