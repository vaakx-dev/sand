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
