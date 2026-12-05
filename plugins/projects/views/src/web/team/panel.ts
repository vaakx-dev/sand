import type { ProjectAgentSummary } from '@sand/projects/contract'
import type { WorkState } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import type { Thread } from '@sand/web-client/contract'
import { derive, div, dynamicChild, list, show, sig, span, type Child } from '@vaakx-dev/vrui'
import { toggleAgentPause, type Parts } from '../parts'
import { agentStatusLabel, agentWorkState, formatBudget } from '../status'

const workerState = (worker: Thread): WorkState => {
  if (worker.waiting) return 'waiting'
  if (worker.running) return 'running'
  return 'done'
}

const workerStatusLabel = (worker: Thread) => {
  if (worker.waiting) return 'Waiting'
  if (worker.running) return 'Working'
  return 'Done'
}

const workerOrder = (first: Thread, second: Thread) => {
  const rank = (thread: Thread) => (thread.waiting ? 0 : thread.running ? 1 : 2)
  const diff = rank(first) - rank(second)
  return diff !== 0 ? diff : second.info.updated - first.info.updated
}

const leadWorkers = (parts: Parts, leadId: string) => {
  parts.tick()
  return parts.ctx.threads
    .list()
    .filter(thread => thread.info.parent === leadId)
    .toSorted(workerOrder)
}

const statusText = (active: boolean, label: string) =>
  span({ class: active ? 'text-xs text-neutral-200' : 'text-xs text-neutral-500' }, label)

const panelBody = (...children: Child[]) =>
  div({ class: 'flex min-w-0 flex-col px-2 pt-2 pb-4' }, ...children)

const leadRow = (parts: Parts, lead: ProjectAgentSummary, onOpen: () => void) => {
  const { kit } = parts.ctx
  const attention = lead.status === 'waiting' || lead.status === 'limited'
  return kit.listRow({
    title: lead.name,
    ...(lead.domain && { meta: lead.domain }),
    lead: kit.stateIcon(agentWorkState(lead.status), 'sm', attention),
    trail: statusText(lead.status === 'working', agentStatusLabel(lead.status)),
    opens: true,
    onClick: onOpen,
  })
}

const workerRow = (parts: Parts, worker: Thread) => {
  const { kit } = parts.ctx
  return kit.listRow({
    title: worker.info.title || 'Worker',
    lead: kit.stateIcon(workerState(worker), 'sm', Boolean(worker.waiting)),
    trail: statusText(Boolean(worker.running), workerStatusLabel(worker)),
  })
}

const leadHead = (parts: Parts, lead: ProjectAgentSummary, onBack: () => void) => {
  const { kit } = parts.ctx
  const attention = lead.status === 'waiting' || lead.status === 'limited'
  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-1' },
    kit.backButton({ title: 'Back to Team', onClick: onBack }),
    div(
      { class: 'flex min-w-0 flex-1 items-center gap-2 px-1' },
      kit.stateIcon(agentWorkState(lead.status), 'sm', attention),
      kit.sheetTitle(lead.name),
    ),
  )
}

const leadInspector = (parts: Parts, lead: ProjectAgentSummary) => {
  const { kit } = parts.ctx
  const attention = lead.status === 'waiting' || lead.status === 'limited'
  const budget = formatBudget(lead.spent, lead.budget)
  const workers = derive(() => leadWorkers(parts, lead.id))

  return panelBody(
    kit.groupHeading('Details', {
      icon: 'pencil',
      label: 'Edit team lead',
      onClick: () => parts.openTeamSheet(lead.projectId, lead),
    }),
    lead.domain ? kit.cardItem({ lead: kit.icon('tag', 'sm'), end: lead.domain }, 'Domain') : null,
    kit.cardItem(
      {
        lead: kit.stateIcon(agentWorkState(lead.status), 'sm', attention),
        end: agentStatusLabel(lead.status),
        onClick: () => void toggleAgentPause(parts, lead),
      },
      'Status',
    ),
    budget ? kit.cardItem({ lead: kit.icon('sparkles', 'sm'), end: budget }, 'Spend') : null,
    kit.cardRule(),
    kit.groupHeading('Active workers'),
    list(
      workers,
      worker => worker.id,
      worker => dynamicChild(worker, current => workerRow(parts, current)),
      div({ class: 'flex flex-col gap-px' }),
    ),
    show(
      () => !workers.get().length,
      () => kit.emptyState({ text: 'No active workers.' }),
    ),
  )
}

const teamList = (parts: Parts, projectId: string, onSelect: (id: string) => void) => {
  const { kit } = parts.ctx
  const teams = derive(() => parts.store.teams(projectId))
  return panelBody(
    kit.groupHeading('Team Leads', {
      icon: 'plus',
      label: 'Add team lead',
      onClick: () => parts.openTeamSheet(projectId),
    }),
    list(
      teams,
      lead => lead.id,
      lead => dynamicChild(lead, value => leadRow(parts, value, () => onSelect(value.id))),
      div({ class: 'flex flex-col gap-px' }),
    ),
    show(
      () => !teams.get().length,
      () => kit.emptyState({ text: 'No team leads yet.' }),
    ),
  )
}

const teamPanel = (parts: Parts, projectIdOf: (subject: Subject) => string | undefined) => {
  const selectedId = sig<string | undefined>(undefined)

  const selectedLead = (subject: Subject) => {
    const id = selectedId.get()
    if (!id) return undefined
    const projectId = projectIdOf(subject)
    if (!projectId) return undefined
    return parts.store.teams(projectId).find(lead => lead.id === id)
  }

  const clearSelection = () => selectedId.set(undefined)

  return {
    clearSelection,
    head(subject: () => Subject) {
      const lead = selectedLead(subject())
      return lead ? leadHead(parts, lead, clearSelection) : undefined
    },
    render(subject: () => Subject) {
      return dynamicChild(
        derive(() => selectedLead(subject())),
        lead => {
          if (lead) return leadInspector(parts, lead)
          const projectId = projectIdOf(subject())
          return projectId ? teamList(parts, projectId, id => selectedId.set(id)) : null
        },
      )
    },
  }
}

export { teamPanel }
