import { useSandTheme } from '@sand/ui'
import type { ReactNode } from 'react'
import type { DiffLine, DiffNote } from '../../contract'
import type { Highlight } from '../patch/highlight'
import { quotable } from '../patch/line'
import type { PatchRows } from '../patch/rows'
import type { SplitPair } from '../patch/split'
import type { LineSpan } from '../select/picker'
import { DiffRow } from './diff-row'

type Numbers = 'old' | 'new' | 'both'

export interface RowLook {
  pickedSpan?: LineSpan
  selectable: boolean
  highlight?: Highlight
  notes: (DiffNote | null)[]
}

const FILLER: DiffLine = { kind: 'empty', text: '' }
const BLANK_GAP: DiffLine = { kind: 'gap', text: '' }

const isPicked = (span: LineSpan | undefined, index: number) => span !== undefined && index >= span.from && index <= span.to

function renderLineRow(look: RowLook, lines: DiffLine[], index: number, numbers: Numbers, key: string | number) {
  const line = lines[index]!
  const canPick = look.selectable && quotable(line)
  return (
    <DiffRow
      key={key}
      line={line}
      highlight={look.highlight}
      numbers={numbers}
      selected={canPick && isPicked(look.pickedSpan, index)}
      rowIndex={canPick ? index : undefined}
    />
  )
}

function withNotes<T>(items: T[], notesAfter: (item: T) => DiffNote[], render: (run: T[], key: number) => ReactNode): ReactNode {
  const parts: ReactNode[] = []
  let run: T[] = []
  let chunk = 0
  for (const item of items) {
    run.push(item)
    const after = notesAfter(item)
    if (!after.length) continue
    parts.push(render(run, chunk++))
    after.forEach((note, idx) => {
      parts.push(
        <div key={`note-${chunk}-${idx}`} style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif' }}>
          {note()}
        </div>,
      )
    })
    run = []
  }
  if (!parts.length) return render(run, 0)
  if (run.length) parts.push(render(run, chunk++))
  return <div>{parts}</div>
}

const notesAt = ({ notes }: RowLook, indexes: (number | undefined)[]) =>
  [...new Set(indexes)].flatMap(index => {
    const note = index === undefined ? null : notes[index]
    return note ? [note] : []
  })

export function UnifiedRows({ look, rows }: { look: RowLook; rows: PatchRows }) {
  return (
    <>
      {withNotes(
        rows.lines.map((_, index) => index),
        index => notesAt(look, [index]),
        (run, key) => (
          <div key={key} style={{ overflowX: 'auto' }}>
            <div style={{ width: 'max-content', minWidth: '100%' }}>
              {run.map(index => renderLineRow(look, rows.lines, index, 'both', index))}
            </div>
          </div>
        ),
      )}
    </>
  )
}

function renderSideRow(look: RowLook, lines: DiffLine[], index: number | undefined, side: 'old' | 'new', key: number) {
  if (index === undefined) return <DiffRow key={key} line={FILLER} numbers={side} />
  if (side === 'new' && lines[index]!.kind === 'gap') return <DiffRow key={key} line={BLANK_GAP} numbers={side} />
  return renderLineRow(look, lines, index, side, key)
}

function SplitColumn({ look, lines, pairs, side }: { look: RowLook; lines: DiffLine[]; pairs: SplitPair[]; side: 'old' | 'new' }) {
  const { tokens } = useSandTheme()
  return (
    <div
      style={{
        minWidth: 0,
        flex: 1,
        overflowX: 'auto',
        borderRight: side === 'old' ? `1px solid ${tokens.borderColor}` : undefined,
      }}
    >
      <div style={{ width: 'max-content', minWidth: '100%' }}>
        {pairs.map((pair, idx) => renderSideRow(look, lines, side === 'old' ? pair.left : pair.right, side, idx))}
      </div>
    </div>
  )
}

export function SplitRows({ look, rows }: { look: RowLook; rows: PatchRows }) {
  return (
    <>
      {withNotes(
        rows.pairs,
        pair => notesAt(look, [pair.left, pair.right]),
        (run, key) => (
          <div key={key} style={{ display: 'flex' }}>
            <SplitColumn look={look} lines={rows.lines} pairs={run} side="old" />
            <SplitColumn look={look} lines={rows.lines} pairs={run} side="new" />
          </div>
        ),
      )}
    </>
  )
}
