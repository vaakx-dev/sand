import { DomBridge, useSandTheme } from '@sand/ui'
import { type ReactNode, useCallback } from 'react'
import type { DiffLine, DiffMark, FileChangeKind } from '../contract'
import type { Highlight } from '../patch/highlight'

type Numbers = 'old' | 'new' | 'both'

function renderMarkedText(text: string, marks: DiffMark[] | undefined, markBg: string): ReactNode {
  if (!marks || marks.length === 0) return text || ' '
  const parts: ReactNode[] = []
  let cursor = 0
  marks.forEach((mark, idx) => {
    if (mark.start > cursor) parts.push(text.slice(cursor, mark.start))
    parts.push(
      <mark
        key={idx}
        style={{
          backgroundColor: markBg,
          color: 'inherit',
          borderRadius: 2,
        }}
      >
        {text.slice(mark.start, mark.end)}
      </mark>,
    )
    cursor = mark.end
  })
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

export function DiffRow({
  line,
  highlight,
  numbers,
  selected = false,
  rowIndex,
}: {
  line: DiffLine
  highlight?: Highlight
  numbers: Numbers
  selected?: boolean
  rowIndex?: number
}) {
  const { tokens } = useSandTheme()

  if (line.kind === 'gap') {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          minHeight: 24,
          padding: '2px 12px',
          backgroundColor: tokens.backgroundElevated,
          color: tokens.colorMuted,
          borderTop: `1px solid ${tokens.borderColor}`,
          borderBottom: `1px solid ${tokens.borderColor}`,
          fontSize: 11,
          lineHeight: '18px',
          whiteSpace: 'pre',
        }}
      >
        {line.text || ' '}
      </div>
    )
  }

  const isAdd = line.kind === 'add'
  const isDel = line.kind === 'del'
  const isEmpty = line.kind === 'empty'

  const rowBg = selected
    ? tokens.infoBg
    : isAdd
      ? tokens.successBg
      : isDel
        ? tokens.dangerBg
        : isEmpty
          ? tokens.backgroundElevated
          : 'transparent'

  const markBg = isAdd ? tokens.successBorder : isDel ? tokens.dangerBorder : 'transparent'
  const sign = isAdd ? '+' : isDel ? '-' : ' '
  const signColor = isAdd ? tokens.success : isDel ? tokens.danger : tokens.colorSubtle

  const gutterStyle = {
    width: 40,
    flexShrink: 0,
    padding: '0 6px',
    textAlign: 'right' as const,
    color: tokens.colorSubtle,
    fontVariantNumeric: 'tabular-nums',
    userSelect: 'none' as const,
    cursor: rowIndex !== undefined ? 'pointer' : 'default',
  }

  const useHighlight = Boolean(highlight && !line.marks?.length && !isEmpty)
  const mountHighlighted = useCallback(
    (host: HTMLDivElement) => {
      if (!highlight) return
      const nodes = highlight(line.text)
      if (nodes.length) host.replaceChildren(...nodes)
      else host.textContent = ' '
      return () => host.replaceChildren()
    },
    [highlight, line.text],
  )

  return (
    <div
      data-row={rowIndex !== undefined ? String(rowIndex) : undefined}
      style={{
        display: 'flex',
        alignItems: 'stretch',
        minHeight: 20,
        lineHeight: '20px',
        backgroundColor: rowBg,
        color: tokens.color,
        whiteSpace: 'pre',
      }}
    >
      {numbers === 'old' || numbers === 'both' ? (
        <span data-side="old" style={gutterStyle}>
          {line.old ?? ''}
        </span>
      ) : null}
      {numbers === 'new' || numbers === 'both' ? (
        <span data-side="new" style={gutterStyle}>
          {line.new ?? ''}
        </span>
      ) : null}
      <span
        style={{
          width: 16,
          flexShrink: 0,
          textAlign: 'center',
          color: signColor,
          userSelect: 'none',
        }}
      >
        {sign}
      </span>
      {useHighlight ? (
        <DomBridge mount={mountHighlighted} style={{ flex: 1, paddingRight: 12 }} />
      ) : (
        <span style={{ flex: 1, paddingRight: 12 }}>{isEmpty ? ' ' : renderMarkedText(line.text, line.marks, markBg)}</span>
      )}
    </div>
  )
}

export function FileKindMark({ kind }: { kind: FileChangeKind }) {
  const { tokens } = useSandTheme()
  const spec = {
    added: { label: 'A', color: tokens.success },
    modified: { label: 'M', color: tokens.warning },
    deleted: { label: 'D', color: tokens.danger },
    renamed: { label: 'R', color: tokens.info },
    conflicted: { label: '!', color: tokens.danger },
    untracked: { label: 'U', color: tokens.success },
  }[kind]

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 16,
        fontSize: 11,
        fontWeight: 600,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        color: spec.color,
        flexShrink: 0,
      }}
    >
      {spec.label}
    </span>
  )
}

export function PathLabel({ path }: { path: string }) {
  const { tokens } = useSandTheme()
  const slash = path.lastIndexOf('/')
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ''
  const name = slash >= 0 ? path.slice(slash + 1) : path

  return (
    <span
      style={{
        display: 'inline-flex',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 13,
      }}
    >
      {dir ? <span style={{ color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis' }}>{dir}</span> : null}
      <span style={{ color: tokens.color, fontWeight: 500, flexShrink: 0 }}>{name}</span>
    </span>
  )
}

export function LineStat({ add, del }: { add: number; del: number }) {
  const { tokens } = useSandTheme()
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 11,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontVariantNumeric: 'tabular-nums',
        flexShrink: 0,
      }}
    >
      {add > 0 ? <span style={{ color: tokens.success }}>+{add}</span> : null}
      {del > 0 ? <span style={{ color: tokens.danger }}>-{del}</span> : null}
    </span>
  )
}
