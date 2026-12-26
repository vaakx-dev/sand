import { Fragment } from 'react'
import type { ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { isRecord, tildeHome } from '@sand/util'
import { readAtLine } from '../at-line'

type Kind = 'same' | 'add' | 'del'

interface Row {
  kind: Kind
  number: number | undefined
  text: string
}

const tones: Record<Kind, string> = {
  same: 'text-neutral-400',
  add: 'bg-success-500/10 text-success-200',
  del: 'bg-danger-500/10 text-danger-200',
}

const marks: Record<Kind, string> = { same: ' ', add: '+', del: '−' }

const sharedHead = (a: string[], b: string[]) => {
  let count = 0
  while (count < a.length && count < b.length && a[count] === b[count]) count++
  return count
}

const sharedTail = (a: string[], b: string[], head: number) => {
  let count = 0
  while (count < a.length - head && count < b.length - head && a.at(-1 - count) === b.at(-1 - count)) count++
  return count
}

const diff = (before: string, after: string, start: number | undefined) => {
  const old = before.split('\n')
  const next = after.split('\n')
  const head = sharedHead(old, next)
  const tail = sharedTail(old, next, head)
  const removed = old.length - head - tail
  const added = next.length - head - tail
  const lines = old.length + added
  const row = (index: number): Row => {
    const deleted = index >= head && index < head + removed
    const offset = deleted || index < head ? index : index - removed
    const kind = deleted ? 'del' : offset >= head && offset < next.length - tail ? 'add' : 'same'
    return { kind, number: start === undefined ? undefined : start + offset, text: (deleted ? old : next)[offset]! }
  }
  const digits = start === undefined ? 1 : String(start + Math.max(head + removed, next.length) - 1).length
  return { added, removed, lines, row, digits }
}

const rowView = ({ kind, number, text }: Row, index: number) => (
  <Fragment key={index}>
    <span className={['pr-2 pl-3 text-right select-none', tones[kind]].filter(Boolean).join(' ')}>{number ?? marks[kind]}</span>
    <span className={['pr-3 whitespace-pre-wrap wrap-anywhere', tones[kind]].filter(Boolean).join(' ')}>{text || ' '}</span>
  </Fragment>
)

const pathView = (path: string, index: number) => (
  <span key={index} className={['px-3 pb-1 text-neutral-200', index > 0 && 'pt-3'].filter(Boolean).join(' ')} style={{ gridColumn: '1 / -1' }}>
    {tildeHome(path)}
  </span>
)

const changeInputs = (input: unknown): unknown[] => {
  if (!isRecord(input)) return []
  return Array.isArray(input.edits) ? input.edits : [input]
}

export const editRenderer = ({ fold }: Kit, { errorBody, field, resultText }: ToolViews): ToolRenderer => {
  const summarize = (tool: ToolView) => {
    const lines = tool.result ? resultText(tool.result).split('\n') : []
    const changes = changeInputs(tool.call.input).map((change, index) => {
      const path = field(change, 'path')
      const start = lines[index] === undefined ? undefined : readAtLine(lines[index])
      return { path, ...diff(field(change, 'old_string'), field(change, 'new_string'), start) }
    })
    const added = changes.reduce((sum, change) => sum + change.added, 0)
    const removed = changes.reduce((sum, change) => sum + change.removed, 0)
    return { changes, meta: `+${added} −${removed}` }
  }
  const cache = new WeakMap<object, { result: ToolView['result']; summary: ReturnType<typeof summarize> }>()
  const summary = (tool: ToolView) => {
    const input = tool.call.input
    if (!isRecord(input)) return summarize(tool)
    const known = cache.get(input)
    if (known && known.result === tool.result) return known.summary
    const value = summarize(tool)
    cache.set(input, { result: tool.result, summary: value })
    return value
  }
  const paths = (tool: ToolView) => [...new Set(changeInputs(tool.call.input).map(change => field(change, 'path')))]
  return {
    icon: 'pencil',
    verb: 'Edited',
    activeVerb: 'Editing',
    label: tool => paths(tool).join(', '),
    meta: tool => (tool.status === 'pending' ? '' : summary(tool).meta),
    copy: tool => paths(tool).join('\n'),
    body(tool) {
      if (tool.result?.isError) return errorBody(tool)
      const { changes } = summary(tool)
      const titled = changes.length > 1
      const lines = changes.reduce((total, change) => total + change.lines + Number(titled), 0)
      const digits = changes.reduce((max, change) => Math.max(max, change.digits), 1)
      return fold({
        lines,
        render(limit) {
          const rows = []
          for (const change of changes) {
            if (rows.length >= limit) break
            if (titled) rows.push(pathView(change.path, rows.length))
            for (let i = 0; i < change.lines && rows.length < limit; i++) rows.push(rowView(change.row(i), rows.length))
          }
          return (
            <div className="grid overflow-hidden rounded-lg bg-neutral-800 py-2 font-mono text-xs" style={{ gridTemplateColumns: `calc(${digits}ch + 1.25rem) minmax(0, 1fr)` }}>
              {rows}
            </div>
          )
        },
      })
    },
  }
}
