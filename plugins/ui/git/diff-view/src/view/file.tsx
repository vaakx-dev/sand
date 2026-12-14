import type { DiffPatch } from '@sand/git-diff/contract'
import type { Markdown } from '@sand/markdown/contract'
import { derive, read, type Sig, useComputed, useSignal } from '@sand/reactive'
import { EmptyState } from '@sand/ui'
import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef } from 'react'
import type { DiffFileOptions, DiffLine } from '../contract'
import { highlighter } from '../patch/highlight'
import { patchRows } from '../patch/rows'
import type { LinePicker } from '../select/picker'
import { SplitRows, UnifiedRows } from './rows'

export interface FileViewDeps {
  markdown: Sig<Markdown | undefined>
  picker?: LinePicker
}

const rowIndex = (target: EventTarget | null, onNumber: boolean) => {
  if (!(target instanceof Element)) return undefined
  if (onNumber && !target.closest('[data-side]')) return undefined
  const value = target.closest<HTMLElement>('[data-row]')?.dataset.row
  return value === undefined ? undefined : Number(value)
}

function LinesView({ deps, patch, options }: { deps: FileViewDeps; patch: DiffPatch; options: DiffFileOptions }) {
  const rows = useMemo(() => patchRows(patch), [patch])
  const draggingRef = useRef(false)
  const picker = deps.picker

  useEffect(() => {
    if (!picker) return
    const onPointerUp = () => {
      if (!draggingRef.current) return
      draggingRef.current = false
      picker.release()
    }
    document.addEventListener('pointerup', onPointerUp)
    return () => document.removeEventListener('pointerup', onPointerUp)
  }, [picker])

  const split = useComputed(() => read(options.split))
  const md = useComputed(() => deps.markdown.get())
  const pickedDerived = useMemo(() => (picker ? picker.of(patch.path) : derive(() => undefined)), [picker, patch.path])
  useEffect(() => () => pickedDerived.dispose(), [pickedDerived])
  const pickedSpan = useSignal(pickedDerived)
  const notes = useMemo(() => (options.decorate ? rows.lines.map(line => options.decorate!(line)) : []), [rows.lines, options.decorate])

  const look = {
    pickedSpan,
    selectable: Boolean(picker),
    highlight: highlighter(md, patch.path),
    notes,
  }

  const onPointerDown = picker
    ? (event: ReactPointerEvent<HTMLDivElement>) => {
        const index = event.button === 0 ? rowIndex(event.target, true) : undefined
        if (index === undefined) return
        event.preventDefault()
        draggingRef.current = event.pointerType === 'mouse'
        picker.pick(patch.path, rows.lines, index, event.shiftKey, draggingRef.current)
      }
    : undefined

  const onPointerOver = picker
    ? (event: ReactPointerEvent<HTMLDivElement>) => {
        const index = draggingRef.current ? rowIndex(event.target, false) : undefined
        if (index !== undefined) picker.drag(patch.path, index)
      }
    : undefined

  return (
    <div
      style={{
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 12,
      }}
      onPointerDown={onPointerDown}
      onPointerOver={onPointerOver}
    >
      {split ? <SplitRows look={look} rows={rows} /> : <UnifiedRows look={look} rows={rows} />}
    </div>
  )
}

export function DiffFileView({ deps, patch, options }: { deps: FileViewDeps; patch: DiffPatch; options: DiffFileOptions }) {
  if (patch.tooLarge) return <EmptyState title="This diff is too large to show" style={{ padding: 16 }} />
  if (patch.binary) return <EmptyState title="Binary file" style={{ padding: 16 }} />
  const rows = patchRows(patch)
  if (!rows.lines.length) return <EmptyState title={patch.from ? 'Renamed without changes' : 'No line changes'} style={{ padding: 16 }} />
  return <LinesView deps={deps} patch={patch} options={options} />
}

export type { DiffLine }
