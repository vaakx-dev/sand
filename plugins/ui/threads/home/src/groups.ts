import type { GroupAction, ShellGroup, ShellRow } from '@sand/ui-shell/contract'

export interface ListEntry {
  row: ShellRow
  moved: number
  snoozed?: number
  archived?: boolean
  pinned?: boolean
}

export interface ListGroupsInput {
  id: string
  label: string
  entries: ListEntry[]
  action?: GroupAction
  empty?: string
  archived?: { limit: number; more(): void }
}

function sameAction(a?: GroupAction, b?: GroupAction) {
  if (a === b) return true
  return a && b && a.label === b.label && a.icon === b.icon && 'run' in a && 'run' in b && a.run === b.run
}

export function groupCache() {
  let previous: ShellGroup[] = []
  return (groups: ShellGroup[]) => {
    const next = groups.map(group => {
      const old = previous.find(item => item.id === group.id)
      if (!old || old.label !== group.label || old.total !== group.total || old.fold !== group.fold || old.empty !== group.empty ||
        !sameAction(old.action, group.action) || old.menu !== group.menu || old.icon !== group.icon) return group
      return old.rows.length === group.rows.length && old.rows.every((row, i) => row === group.rows[i]) ? old : group
    })
    if (next.length !== previous.length || next.some((group, i) => group !== previous[i])) previous = next
    return previous
  }
}

export const pageSize = 50

const newest = (entries: ListEntry[]) => entries.toSorted((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.moved - a.moved)

const group = (id: string, label: string, entries: ListEntry[], extra?: Partial<ShellGroup>): ShellGroup[] =>
  entries.length ? [{ id, label, rows: entries.map(entry => entry.row), ...extra }] : []

const archivedGroup = (entries: ListEntry[], { limit, more }: NonNullable<ListGroupsInput['archived']>) => {
  const hidden = entries.length - limit
  return group('archived', 'Archived', entries.slice(0, limit), {
    fold: 'closed',
    total: entries.length,
    ...(hidden > 0 && { action: { label: `Show ${Math.min(hidden, pageSize)} more`, icon: 'down', run: more } }),
  })
}

export const listGroups = ({ id, label, entries, action, empty, archived }: ListGroupsInput): ShellGroup[] => {
  const gone = newest(entries.filter(entry => entry.archived))
  const snoozed = newest(entries.filter(entry => entry.snoozed && !entry.archived))
  const open = entries.filter(entry => !entry.snoozed && !entry.archived)
  const working = newest(open.filter(entry => entry.row.status === 'running'))
  const active = newest(open.filter(entry => entry.row.status !== 'running'))
  return [
    { id, label, rows: active.map(entry => entry.row), ...(action && { action }), ...(!entries.length && empty !== undefined && { empty }) },
    ...group('working', 'Working', working),
    ...group('snoozed', 'Snoozed', snoozed, { fold: 'closed' }),
    ...(archived ? archivedGroup(gone, archived) : []),
  ]
}
