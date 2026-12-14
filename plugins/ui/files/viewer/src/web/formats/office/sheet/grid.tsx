import { useSandTheme } from '@sand/ui'
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Axis } from './axis'
import type { Cell, Range, Sheet } from './workbook'

interface Span {
  first: number
  end: number
}

interface Area {
  rows: Span
  columns: Span
  x: number
  y: number
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

interface Track {
  shown: Span
  whole: Span
  origin: number
  frozen: boolean
}

interface Layout {
  sheet: Sheet
  rows: Axis
  columns: Axis
  frozenRows: number
  frozenColumns: number
  numberWidth: number
  top: number
  left: number
}

const HEADER_PX = 20
const ROW_CHUNK = 32
const COLUMN_CHUNK = 8
const OVERFLOW_COLUMNS = 8
const MAX_FROZEN_PX = 200
const DIGIT_PX = 7
const NUMBER_PADDING_PX = 16

const px = (value: number) => `${value}px`
const letters = (index: number): string => (index < 26 ? '' : letters(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26))
const counted = (span: Span) => Array.from({ length: Math.max(0, span.end - span.first) }, (_, offset) => span.first + offset)
const frozenWithin = (axis: Axis, count: number) => counted({ first: 0, end: count + 1 }).findLast(kept => axis.start(kept) <= MAX_FROZEN_PX) ?? 0

const layoutOf = (sheet: Sheet): Layout => {
  const rows = new Axis(sheet.rows)
  const columns = new Axis(sheet.columns)
  const frozenRows = frozenWithin(rows, sheet.frozen.rows)
  const frozenColumns = frozenWithin(columns, sheet.frozen.columns)
  const numberWidth = String(rows.count).length * DIGIT_PX + NUMBER_PADDING_PX
  return { sheet, rows, columns, frozenRows, frozenColumns, numberWidth, top: HEADER_PX + rows.start(frozenRows), left: numberWidth + columns.start(frozenColumns) }
}

const spanAt = (axis: Axis, frozen: number, scrolled: number, viewport: number, chunk: number): Span => {
  const base = axis.start(frozen)
  const first = axis.at(base + scrolled)
  const last = axis.at(base + scrolled + viewport)
  return { first: Math.max(frozen, (Math.floor(first / chunk) - 1) * chunk), end: Math.min(axis.count, (Math.ceil((last + 1) / chunk) + 1) * chunk) }
}

const box = (rect: Rect): CSSProperties => ({ left: px(rect.x), top: px(rect.y), width: px(rect.width), height: px(rect.height) })
const framed = (rect: Rect): CSSProperties => box({ x: rect.x - 1, y: rect.y - 1, width: rect.width + 1, height: rect.height + 1 })

const rectOf = (layout: Layout, area: Area, range: Range): Rect => ({
  x: layout.columns.start(range.left) - area.x,
  y: layout.rows.start(range.top) - area.y,
  width: layout.columns.start(range.right + 1) - layout.columns.start(range.left),
  height: layout.rows.start(range.bottom + 1) - layout.rows.start(range.top),
})

const within = (range: Range, row: number, column: number) => row >= range.top && row <= range.bottom && column >= range.left && column <= range.right

const piecesIn = (layout: Layout, area: Area, bounds: Range) =>
  layout.sheet.merges.flatMap(merge => {
    const piece = {
      top: Math.max(merge.top, bounds.top),
      left: Math.max(merge.left, bounds.left),
      bottom: Math.min(merge.bottom, bounds.bottom),
      right: Math.min(merge.right, bounds.right),
    }
    const shown =
      piece.top <= piece.bottom &&
      piece.left <= piece.right &&
      piece.bottom >= area.rows.first &&
      piece.top < area.rows.end &&
      piece.right >= area.columns.first &&
      piece.left < area.columns.end
    return shown ? [{ merge, piece }] : []
  })

const overflowEnd = (layout: Layout, row: number, column: number, cell: Cell, bounds: Range, covered: (row: number, column: number) => boolean) => {
  if (cell.wrap || cell.align !== 'left') return column
  const cells = layout.sheet.cells.get(row)
  let end = column
  while (end < Math.min(bounds.right, column + OVERFLOW_COLUMNS) && !cells?.has(end + 1) && !covered(row, end + 1)) end += 1
  return end
}

const frozenTrack = (count: number, origin: number): Track => ({ shown: { first: 0, end: count }, whole: { first: 0, end: count }, origin, frozen: true })
const movingTrack = (axis: Axis, frozen: number, shown: Span): Track => ({ shown, whole: { first: frozen, end: axis.count }, origin: axis.start(frozen), frozen: false })

function Pane({ layout, rows, columns }: { layout: Layout; rows: Track; columns: Track }) {
  const { tokens } = useSandTheme()
  const area = { rows: rows.shown, columns: columns.shown, x: columns.origin, y: rows.origin }
  const bounds = { top: rows.whole.first, left: columns.whole.first, bottom: rows.whole.end - 1, right: columns.whole.end - 1 }

  const left = layout.columns.start(area.columns.first) - area.x
  const top = layout.rows.start(area.rows.first) - area.y
  const width = layout.columns.start(area.columns.end) - layout.columns.start(area.columns.first)
  const height = layout.rows.start(area.rows.end) - layout.rows.start(area.rows.first)

  const headerStyle: CSSProperties = {
    position: 'absolute',
    overflow: 'hidden',
    border: `1px solid ${tokens.borderColor}`,
    backgroundColor: tokens.backgroundElevated,
    paddingTop: 1,
    fontSize: 12,
    lineHeight: '16px',
    color: tokens.colorMuted,
  }

  const renderCell = (range: Range, cell: Cell | undefined, key: string) => (
    <div
      key={key}
      style={{
        position: 'absolute',
        overflow: 'hidden',
        border: `1px solid ${tokens.borderColor}`,
        backgroundColor: tokens.background,
        padding: '1px 4px 0',
        fontSize: 12,
        lineHeight: '16px',
        color: tokens.color,
        whiteSpace: cell?.wrap ? 'pre-wrap' : 'nowrap',
        overflowWrap: cell?.wrap ? 'break-word' : undefined,
        textAlign: cell?.align ?? 'left',
        fontWeight: cell?.bold ? 600 : undefined,
        fontStyle: cell?.italic ? 'italic' : undefined,
        ...framed(rectOf(layout, area, range)),
      }}
    >
      {cell?.text ?? ''}
    </div>
  )

  const pieces = piecesIn(layout, area, bounds)
  const covered = (row: number, column: number) => pieces.some(({ piece }) => within(piece, row, column))
  const lowest = Math.max(bounds.left, area.columns.first - OVERFLOW_COLUMNS)

  const nodes: ReactNode[] = []

  for (const row of counted(area.rows)) {
    if (layout.sheet.rows[row]! > 0) {
      nodes.push(
        <div
          key={`rl-${row}`}
          style={{
            position: 'absolute',
            borderBottom: `1px solid ${tokens.borderColor}`,
            ...box({ x: left, y: layout.rows.start(row) - area.y, width, height: layout.sheet.rows[row]! }),
          }}
        />,
      )
    }
  }
  for (const column of counted(area.columns)) {
    if (layout.sheet.columns[column]! > 0) {
      nodes.push(
        <div
          key={`cl-${column}`}
          style={{
            position: 'absolute',
            borderRight: `1px solid ${tokens.borderColor}`,
            ...box({ x: layout.columns.start(column) - area.x, y: top, width: layout.sheet.columns[column]!, height }),
          }}
        />,
      )
    }
  }

  for (const row of counted(area.rows)) {
    for (const [column, cell] of layout.sheet.cells.get(row) ?? []) {
      if (column < lowest || column >= area.columns.end || column > bounds.right || covered(row, column)) continue
      const right = overflowEnd(layout, row, column, cell, bounds, covered)
      if (right < area.columns.first) continue
      nodes.push(renderCell({ top: row, left: column, bottom: row, right }, cell, `c-${row}-${column}`))
    }
  }
  pieces.forEach(({ merge, piece }, idx) => {
    const anchored = piece.top === merge.top && piece.left === merge.left
    nodes.push(renderCell(piece, anchored ? layout.sheet.cells.get(merge.top)?.get(merge.left) : undefined, `m-${idx}`))
  })

  if (rows.frozen) {
    for (const column of counted(area.columns)) {
      if (layout.sheet.columns[column]! > 0) {
        nodes.push(
          <div
            key={`ch-${column}`}
            style={{
              ...headerStyle,
              textAlign: 'center',
              ...framed({ x: layout.columns.start(column) - area.x, y: 0, width: layout.sheet.columns[column]!, height: HEADER_PX }),
            }}
          >
            {letters(column)}
          </div>,
        )
      }
    }
  }
  if (columns.frozen) {
    for (const row of counted(area.rows)) {
      if (layout.sheet.rows[row]! > 0) {
        nodes.push(
          <div
            key={`rh-${row}`}
            style={{
              ...headerStyle,
              paddingRight: 6,
              textAlign: 'right',
              ...framed({ x: 0, y: layout.rows.start(row) - area.y, width: layout.numberWidth, height: layout.sheet.rows[row]! }),
            }}
          >
            {String(row + 1)}
          </div>,
        )
      }
    }
  }
  if (rows.frozen && columns.frozen) {
    nodes.push(<div key="corner" style={{ ...headerStyle, ...framed({ x: 0, y: 0, width: layout.numberWidth, height: HEADER_PX }) }} />)
  }

  return <>{nodes}</>
}

export function SheetGrid({ sheet, name }: { sheet: Sheet; name: string }) {
  const { tokens } = useSandTheme()
  const layout = useMemo(() => layoutOf(sheet), [sheet])
  const [shown, setShown] = useState({ rows: { first: 0, end: 0 }, columns: { first: 0, end: 0 } })
  const keyRef = useRef('')
  const scrollerRef = useRef<HTMLDivElement | null>(null)

  const follow = useCallback(
    (scroller: Element) => {
      const next = {
        rows: spanAt(layout.rows, layout.frozenRows, scroller.scrollTop, scroller.clientHeight, ROW_CHUNK),
        columns: spanAt(layout.columns, layout.frozenColumns, scroller.scrollLeft, scroller.clientWidth, COLUMN_CHUNK),
      }
      const nextKey = JSON.stringify(next)
      if (nextKey !== keyRef.current) {
        keyRef.current = nextKey
        setShown(next)
      }
    },
    [layout],
  )

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    follow(scroller)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => follow(scroller))
    ro.observe(scroller)
    return () => ro.disconnect()
  }, [follow])

  const frozenRows = useMemo(() => frozenTrack(layout.frozenRows, -HEADER_PX), [layout])
  const frozenColumns = useMemo(() => frozenTrack(layout.frozenColumns, -layout.numberWidth), [layout])
  const movingRows = movingTrack(layout.rows, layout.frozenRows, shown.rows)
  const movingColumns = movingTrack(layout.columns, layout.frozenColumns, shown.columns)
  const movingWidth = layout.columns.total - layout.columns.start(layout.frozenColumns)
  const movingHeight = layout.rows.total - layout.rows.start(layout.frozenRows)

  return (
    <div
      ref={scrollerRef}
      role="region"
      aria-label={`Sheet ${name}`}
      onScroll={event => follow(event.currentTarget)}
      style={{
        minHeight: 0,
        flex: 1,
        flexBasis: '0px',
        overflow: 'auto',
        overscrollBehavior: 'contain',
      }}
    >
      <div style={{ position: 'relative', width: px(layout.left + movingWidth), height: px(layout.top + movingHeight) }}>
        <div style={{ position: 'sticky', top: 0, zIndex: 20, display: 'flex', borderBottom: `1px solid ${tokens.borderColor}`, height: px(layout.top) }}>
          <div
            style={{
              position: 'sticky',
              left: 0,
              zIndex: 10,
              flexShrink: 0,
              borderRight: `1px solid ${tokens.borderColor}`,
              backgroundColor: tokens.background,
              width: px(layout.left),
              height: px(layout.top),
            }}
          >
            <Pane layout={layout} rows={frozenRows} columns={frozenColumns} />
          </div>
          <div style={{ position: 'relative', flexShrink: 0, backgroundColor: tokens.background, width: px(movingWidth), height: px(layout.top) }}>
            <Pane layout={layout} rows={frozenRows} columns={movingColumns} />
          </div>
        </div>
        <div style={{ display: 'flex' }}>
          <div
            style={{
              position: 'sticky',
              left: 0,
              zIndex: 10,
              flexShrink: 0,
              borderRight: `1px solid ${tokens.borderColor}`,
              backgroundColor: tokens.background,
              width: px(layout.left),
              height: px(movingHeight),
            }}
          >
            <Pane layout={layout} rows={movingRows} columns={frozenColumns} />
          </div>
          <div style={{ position: 'relative', flexShrink: 0, width: px(movingWidth), height: px(movingHeight) }}>
            <Pane layout={layout} rows={movingRows} columns={movingColumns} />
          </div>
        </div>
      </div>
    </div>
  )
}
