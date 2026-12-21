import { jobs, jobsChange, type Jobs, type WireJob } from '@sand/jobs/contract'
import { derive, pulse, useSignal } from '@sand/reactive'
import { ContextMenu, Icon, IconButton, StatusMark, useSandTheme, WorkRow } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import type { Context } from 'drydock'
import { Copy, MoreHorizontal, Square, Terminal } from 'lucide'
import { useEffect, useMemo, useRef, useState } from 'react'

const newestFirst = (a: WireJob, b: WireJob) => b.started - a.started

const runningOf = (all: WireJob[]) => all.filter(job => job.status === 'running').toSorted(newestFirst)

function formatAge(started: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return `${hours}h`
}

export function createCommandsModel(ctx: Context) {
  const changes = pulse(ctx, [jobsChange], [jobs])

  const service = (): Jobs | undefined => {
    changes.version.get()
    return ctx.get(jobs)
  }

  return {
    runningIn: (subject: Subject) => runningOf(service()?.list(subject.session) ?? []),
    detail: (job: WireJob) => service()?.detail(job),
    cancel: (id: string) => void service()?.cancel(id),
  }
}

export type CommandsModel = ReturnType<typeof createCommandsModel>

function CommandRow({ kit, model, job }: { kit: Kit; model: CommandsModel; job: WireJob }) {
  const [open, setOpen] = useState(false)
  const [age, setAge] = useState(() => formatAge(job.started))
  useEffect(() => {
    const timer = setInterval(() => setAge(formatAge(job.started)), 1000)
    return () => clearInterval(timer)
  }, [job.started])
  const detail = useMemo(() => open && model.detail(job), [open, model, job])
  const [menuOpen, setMenuOpen] = useState(false)
  const items = [
    ...(job.cwd ? [{ id: 'copy-path', label: 'Copy path', icon: <Icon node={Copy} size={14} />, onSelect: () => kit.copyText(job.cwd) }] : []),
    { id: 'copy-command', label: 'Copy command', icon: <Icon node={Terminal} size={14} />, onSelect: () => kit.copyText(job.command) },
    { id: 'stop', label: 'Stop', icon: <Icon node={Square} size={14} />, danger: true, onSelect: () => model.cancel(job.id) },
  ]
  return (
    <>
      <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', gap: 4 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <WorkRow
            title={job.label}
            meta={age}
            active={open}
            onClick={() => setOpen(value => !value)}
            mark={<StatusMark status="running" showLabel={false} />}
          />
        </div>
        <ContextMenu
          open={menuOpen}
          onOpenChange={setMenuOpen}
          items={items}
          trigger={
            <IconButton
              size="sm"
              label={`Actions for ${job.label}`}
              title="Actions"
              icon={<Icon node={MoreHorizontal} size={14} />}
              onClick={() => setMenuOpen(o => !o)}
            />
          }
        />
      </div>
      {detail}
    </>
  )
}

export function CommandsSection({ kit, model, subject }: { kit: Kit; model: CommandsModel; subject: () => Subject }) {
  const { tokens } = useSandTheme()
  const readRef = useRef(() => model.runningIn(subject()))
  readRef.current = () => model.runningIn(subject())
  const derived = useMemo(() => derive(() => readRef.current()), [])
  useEffect(() => () => derived.dispose(), [derived])
  const listed = useSignal(derived)

  if (!listed.length) return null

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted }}>Background commands</span>
        <span style={{ fontSize: 11, color: tokens.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{listed.length}</span>
      </div>
      <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
        {listed.map(job => (
          <CommandRow key={job.id} kit={kit} model={model} job={job} />
        ))}
      </div>
    </div>
  )
}
