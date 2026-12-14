import { Icon, IconButton, useSandTheme } from '@sand/ui'
import { ChevronLeft, ChevronRight } from 'lucide'
import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useState } from 'react'
import type { OpenFile } from '../../../../contract'
import { openArchive } from '../archive'
import { Awaited } from '../awaited'
import { OfficeNote } from '../note'
import { type Anchor, type Deck, deckOf, EMU_PER_POINT, type Frame, type Paragraph, type Run, type Shape, type Slide, type TableCell } from './deck'

const ANCHOR_LOOKS: Record<Anchor, CSSProperties['justifyContent']> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }
const STEP_KEYS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, PageUp: -1, ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1 }
const CELL_INSETS = { across: 91_440, down: 45_720 }

const units = (deck: Deck) => {
  const width = (emu: number) => `${(emu / deck.width) * 100}cqw`
  const points = (value: number) => width(value * EMU_PER_POINT)
  const place = (frame: Frame): CSSProperties => ({
    left: `${(frame.x / deck.width) * 100}%`,
    top: `${(frame.y / deck.height) * 100}%`,
    width: `${(frame.width / deck.width) * 100}%`,
    height: `${(frame.height / deck.height) * 100}%`,
    ...(frame.rotation ? { rotate: `${frame.rotation}deg` } : {}),
  })
  return { width, points, place }
}

type Units = ReturnType<typeof units>

const decoration = (run: Run) => [run.underline && 'underline', run.strike && 'line-through'].filter(Boolean).join(' ') || undefined

function PictureShape({ measure, shape }: { measure: Units; shape: Extract<Shape, { kind: 'picture' }> }) {
  const src = useMemo(() => URL.createObjectURL(shape.image), [shape.image])
  useEffect(() => () => URL.revokeObjectURL(src), [src])
  return <img src={src} alt={shape.alt} style={{ position: 'absolute', objectFit: 'cover', ...measure.place(shape.frame) }} />
}

function ParagraphView({ measure, paragraph }: { measure: Units; paragraph: Paragraph }) {
  const hanging = paragraph.bullet ? Math.max(0, -paragraph.indent) : 0
  return (
    <p
      style={{
        margin: 0,
        textAlign: paragraph.align,
        fontSize: measure.points(paragraph.size),
        lineHeight: String(paragraph.lineHeight),
        marginTop: measure.points(paragraph.spaceBefore),
        marginBottom: measure.points(paragraph.spaceAfter),
        paddingLeft: measure.width(paragraph.margin),
        textIndent: measure.width(paragraph.indent),
      }}
    >
      {paragraph.bullet ? <span style={{ display: 'inline-block', minWidth: measure.width(hanging) }}>{paragraph.bullet}{'\u00a0'}</span> : null}
      {paragraph.runs.length > 0
        ? paragraph.runs.map((run, idx) =>
            run.lineBreak ? (
              <br key={idx} />
            ) : (
              <span
                key={idx}
                style={{
                  fontWeight: run.bold ? 700 : undefined,
                  fontStyle: run.italic ? 'italic' : undefined,
                  fontSize: measure.points(run.size),
                  textDecorationLine: decoration(run),
                  fontFamily: run.font ? `"${run.font}", system-ui, sans-serif` : undefined,
                }}
              >
                {run.text}
              </span>
            ),
          )
        : '\u00a0'}
    </p>
  )
}

function SlideFrame({ deck, index, slide }: { deck: Deck; index: number; slide: Slide }) {
  const { tokens } = useSandTheme()
  const measure = useMemo(() => units(deck), [deck])

  const renderCell = (cell: TableCell, key: number) => (
    <td
      key={key}
      colSpan={cell.columnSpan}
      rowSpan={cell.rowSpan}
      style={{
        border: `1px solid ${tokens.borderColor}`,
        verticalAlign: 'top',
        padding: `${measure.width(CELL_INSETS.down)} ${measure.width(CELL_INSETS.across)}`,
      }}
    >
      {cell.paragraphs.map((p, idx) => (
        <ParagraphView key={idx} measure={measure} paragraph={p} />
      ))}
    </td>
  )

  return (
    <div
      role="img"
      aria-label={`Slide ${index + 1}`}
      style={{
        position: 'relative',
        flexShrink: 0,
        overflow: 'hidden',
        borderRadius: 6,
        border: `1px solid ${tokens.borderColor}`,
        backgroundColor: tokens.backgroundElevated,
        lineHeight: 1.25,
        color: tokens.color,
        width: `min(100cqw, ${(deck.width / deck.height) * 100}cqh)`,
        aspectRatio: `${deck.width} / ${deck.height}`,
        containerType: 'inline-size',
      }}
    >
      {slide.shapes.map((shape, idx) => {
        if (shape.kind === 'text') {
          return (
            <div
              key={idx}
              style={{
                position: 'absolute',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: ANCHOR_LOOKS[shape.anchor],
                whiteSpace: !shape.wrap ? 'nowrap' : undefined,
                ...measure.place(shape.frame),
                padding: [shape.insets.top, shape.insets.right, shape.insets.bottom, shape.insets.left].map(measure.width).join(' '),
              }}
            >
              {shape.paragraphs.map((p, pIdx) => (
                <ParagraphView key={pIdx} measure={measure} paragraph={p} />
              ))}
            </div>
          )
        }
        if (shape.kind === 'picture') return <PictureShape key={idx} measure={measure} shape={shape} />
        const total = shape.columns.reduce((sum, width) => sum + width, 0) || 1
        return (
          <div key={idx} style={{ position: 'absolute', ...measure.place(shape.frame) }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <colgroup>
                {shape.columns.map((w, cIdx) => (
                  <col key={cIdx} style={{ width: `${(w / total) * 100}%` }} />
                ))}
              </colgroup>
              <tbody>
                {shape.rows.map((row, rIdx) => (
                  <tr key={rIdx}>{row.map(renderCell)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}

function SlidePane({ deck, index }: { deck: Deck; index: number }) {
  const pending = useMemo(() => deck.slide(index), [deck, index])
  return <Awaited pending={pending} failure={`Couldn't read slide ${index + 1}`} shown={slide => <SlideFrame deck={deck} index={index} slide={slide} />} />
}

function DeckReaderView({ name, deck }: { name: string; deck: Deck }) {
  const { tokens } = useSandTheme()
  const [current, setCurrent] = useState(0)
  const go = (index: number) => setCurrent(Math.max(0, Math.min(deck.count - 1, index)))

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Home') return go(0)
    if (event.key === 'End') return go(deck.count - 1)
    const by = STEP_KEYS[event.key]
    if (by === undefined) return
    event.preventDefault()
    go(current + by)
  }

  return (
    <div
      tabIndex={0}
      aria-label={`${name} slides`}
      onKeyDown={onKeyDown}
      style={{ display: 'flex', minHeight: 0, flex: 1, flexBasis: '0px', flexDirection: 'column', outline: 'none' }}
    >
      <div style={{ display: 'flex', minHeight: 0, flex: 1, alignItems: 'center', justifyContent: 'center', padding: 12, containerType: 'size' }}>
        <SlidePane deck={deck} index={current} />
      </div>
      <div style={{ display: 'flex', height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center', gap: 8, borderTop: `1px solid ${tokens.borderColor}` }}>
        <IconButton
          size="sm"
          label="Previous slide"
          title="Previous slide"
          disabled={current === 0}
          icon={<Icon node={ChevronLeft} size={15} />}
          onClick={() => go(current - 1)}
        />
        <span aria-live="polite" style={{ minWidth: 96, textAlign: 'center', fontSize: 13, color: tokens.colorMuted, fontVariantNumeric: 'tabular-nums' }}>
          Slide {current + 1} of {deck.count}
        </span>
        <IconButton
          size="sm"
          label="Next slide"
          title="Next slide"
          disabled={current === deck.count - 1}
          icon={<Icon node={ChevronRight} size={15} />}
          onClick={() => go(current + 1)}
        />
      </div>
    </div>
  )
}

const deckView = async (file: OpenFile) => {
  const deck = await deckOf(await openArchive(file))
  if (deck.count === 0) return <OfficeNote text="This presentation has no slides." />
  return <DeckReaderView name={file.name} deck={deck} />
}

export { deckView }
