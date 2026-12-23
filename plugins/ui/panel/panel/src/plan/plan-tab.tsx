import { planEdit, planLimit } from '@sand/agent-plan/contract'
import type { Wire } from '@sand/devices-contract'
import type { Markdown } from '@sand/markdown/contract'
import { collectScope, derive, disposeAll, type Sig, useComputed, useSignal } from '@sand/reactive'
import { Button, TextArea, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { byOrder, errorMessage } from '@sand/util'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TasksSection } from '../contract'
import { CommandsSection, type CommandsModel } from './commands'

export interface PlanTabDeps {
  kit: Kit
  markdown: Markdown
  wire: Wire
  plans(agent: string): string | undefined
  commands: CommandsModel
  sections: Sig<TasksSection[]>
}

function PlanEditor({ deps, agent }: { deps: PlanTabDeps; agent: string }) {
  const { tokens } = useSandTheme()
  const current = useComputed(() => deps.plans(agent))
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const startEdit = () => {
    setDraft(current ?? '')
    setError('')
    setEditing(true)
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      await deps.wire.call(planEdit, { agent, text: draft })
      setEditing(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted }}>Plan</span>
        {!editing ? (
          <Button size="sm" variant="ghost" onClick={startEdit}>
            Edit
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <TextArea
            rows={14}
            maxLength={planLimit}
            value={draft}
            placeholder="What this agent is working on and what comes next"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setEditing(false)
              } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                void save()
              }
            }}
          />
          {error ? <div style={{ fontSize: 12, color: tokens.danger }}>{error}</div> : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" loading={saving} onClick={() => void save()}>
              Save
            </Button>
          </div>
        </div>
      ) : current?.trim() ? (
        <div
          role="button"
          tabIndex={0}
          onClick={startEdit}
          onKeyDown={event => {
            if (event.key === 'Enter') startEdit()
          }}
          style={{ cursor: 'pointer', fontSize: 13, lineHeight: '20px', color: tokens.color }}
        >
          <div ref={node => node?.replaceChildren(...deps.markdown.nodes(current, { size: 'compact' }))} />
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={startEdit}
          onKeyDown={event => {
            if (event.key === 'Enter') startEdit()
          }}
          style={{ fontSize: 13, color: tokens.colorMuted, cursor: 'pointer' }}
        >
          No plan yet.
        </div>
      )}
    </div>
  )
}

function PlanSectionSlot({ section, subject }: { section: TasksSection; subject: () => Subject }) {
  const rendered = useMemo(() => collectScope(() => section.render(subject)), [section, subject])
  useEffect(() => () => disposeAll(rendered.scope), [rendered])
  return <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>{rendered.value}</div>
}

export function PlanTabView({ deps, subject }: { deps: PlanTabDeps; subject: () => Subject }) {
  const subjectRef = useRef(subject)
  subjectRef.current = subject
  const currentDerived = useMemo(() => derive(() => subjectRef.current()), [])
  useEffect(() => () => currentDerived.dispose(), [currentDerived])
  const current = useSignal(currentDerived)
  const allSections = useSignal(deps.sections)
  const activeSections = allSections.filter(section => section.shows(current)).toSorted(byOrder)

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 20, padding: 16 }}>
      <PlanEditor deps={deps} agent={current.session} />
      <CommandsSection kit={deps.kit} model={deps.commands} subject={subject} />
      {activeSections.length > 0 ? (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 20 }}>
          {activeSections.map(section => (
            <PlanSectionSlot key={section.id} section={section} subject={subject} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
