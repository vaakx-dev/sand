import type { Entry } from '@sand/logbook/contract'
import { derive, sig, useComputed, useSignal } from '@sand/reactive'
import { Button, EmptyState, Icon, IconButton, Input, useSandTheme } from '@sand/ui'
import { Search, X } from 'lucide'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type LogbookEntryParts, type LogbookFocus, LogbookEntryRow } from './entry'
import { search as searchOf } from './search'
import { sections } from './sections'

export interface LogbookViewParts extends Omit<LogbookEntryParts, 'projectOf' | 'pickTag'> {
  version(): number
  home(): string | undefined
}

export function LogbookTabView({ parts }: { parts: LogbookViewParts }) {
  const { tokens } = useSandTheme()
  const [pickedProject] = useState(() => sig<{ project?: string } | undefined>(undefined))
  const [focus, setFocus] = useState<LogbookFocus | undefined>(undefined)

  const project = () => {
    const choice = pickedProject.get()
    return choice ? choice.project : parts.home()
  }

  const search = useMemo(() => searchOf({ wire: parts.wire, version: parts.version, project }), [parts.wire])
  const query = useSignal(search.query)
  const tag = useSignal(search.tag)
  const entries = useSignal(search.entries)
  const failure = useSignal(search.failure)
  const hasMore = useComputed(() => search.more())
  const currentProject = useComputed(project)
  const projectsRef = useRef(() => parts.projects())
  projectsRef.current = () => parts.projects()
  const projectsDerived = useMemo(() => derive(() => projectsRef.current()), [])
  useEffect(() => () => projectsDerived.dispose(), [projectsDerived])
  const projects = useSignal(projectsDerived)

  const entryParts: LogbookEntryParts = {
    ...parts,
    projectOf: (entry: Entry) => (currentProject === undefined && entry.project ? parts.projectName(entry.project) : undefined),
    pickTag: nextTag => search.tag.set(nextTag),
  }

  const grouped = sections(entries ?? [])
  const emptyText = search.filtered()
    ? 'Nothing matches.'
    : currentProject
      ? `Nothing logged for ${parts.projectName(currentProject) ?? 'this project'} yet.`
      : 'Nothing logged yet.'

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 8, padding: 12 }}>
      <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', gap: 8 }}>
        <Input
          value={query}
          onChange={event => search.query.set(event.target.value)}
          placeholder="Search the Logbook"
          aria-label="Search the Logbook"
          leading={<Icon node={Search} size={14} />}
          containerStyle={{ flex: 1 }}
        />
        <select
          aria-label="Filter by project"
          value={currentProject ?? ''}
          onChange={event => pickedProject.set({ project: event.target.value || undefined })}
          style={{
            height: 32,
            maxWidth: 160,
            padding: '0 8px',
            borderRadius: 6,
            border: `1px solid ${tokens.borderColorHover}`,
            backgroundColor: tokens.backgroundElevated,
            color: tokens.color,
            fontSize: 12,
            fontFamily: 'inherit',
          }}
        >
          <option value="">All projects</option>
          {projects.map(item => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>

      {tag !== undefined ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 8px', fontSize: 12, color: tokens.colorMuted }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Tagged {tag}</span>
          <IconButton size="sm" label="Show all tags" title="Show all tags" icon={<Icon node={X} size={12} />} onClick={() => search.tag.set(undefined)} />
        </div>
      ) : null}

      {failure ? (
        <EmptyState
          title={failure}
          action={
            <Button size="sm" onClick={search.reload}>
              Retry
            </Button>
          }
        />
      ) : !entries ? (
        <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading…</div>
      ) : !entries.length ? (
        <EmptyState title={emptyText} />
      ) : (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
          {grouped.map((section, idx) => (
            <div key={section.label} style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: idx === 0 ? '8px 8px 8px' : '16px 8px 8px' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted }}>{section.label}</span>
                <span style={{ fontSize: 11, color: tokens.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{section.entries.length}</span>
              </div>
              <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
                {section.entries.map(entry => (
                  <LogbookEntryRow key={entry.id} parts={entryParts} entry={entry} focus={focus} setFocus={setFocus} />
                ))}
              </div>
            </div>
          ))}
          {hasMore ? (
            <div style={{ padding: '12px 8px 0' }}>
              <Button size="sm" onClick={search.showMore}>
                Show more
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
