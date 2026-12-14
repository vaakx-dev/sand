import { Button, EmptyState, Icon, IconButton, useSandTheme } from '@sand/ui'
import { Minus, Plus } from 'lucide'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OpenFile } from '../../../contract'
import { type Opened, openPdf, openProblem } from './document'
import { PdfPageView } from './page'

type Opening = { kind: 'opening' } | ({ kind: 'ready' } & Opened) | { kind: 'failed'; error: string }

const NEAR_MARGIN = '100% 0px'
const VISIBLE_STEPS = Array.from({ length: 11 }, (_, index) => index / 10)
const SCROLLING = /auto|scroll/
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]

const scrollParent = (node: Element): Element | null => {
  const parent = node.parentElement
  if (!parent) return null
  return SCROLLING.test(getComputedStyle(parent).overflowY) ? parent : scrollParent(parent)
}

const mostVisible = (heights: Map<number, number>) =>
  [...heights].reduce((best, next) => (next[1] > best[1] || (next[1] === best[1] && next[0] < best[0]) ? next : best), [1, 0])[0]

function PdfReadingView({ document: pdfDoc, shape }: Opened) {
  const { tokens } = useSandTheme()
  const [zoom, setZoom] = useState(1)
  const [room, setRoom] = useState(600)
  const [current, setCurrent] = useState(1)
  const [nearPages, setNearPages] = useState<Set<number>>(() => new Set([1, 2]))
  const stripRef = useRef<HTMLDivElement | null>(null)
  const pageNodesRef = useRef(new Map<number, HTMLDivElement>())

  const onElement = useCallback((number: number, node: HTMLDivElement | null) => {
    if (node) pageNodesRef.current.set(number, node)
    else pageNodesRef.current.delete(number)
  }, [])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width ?? 0
      if (next > 0) setRoom(next)
    })
    ro.observe(strip)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip || typeof IntersectionObserver === 'undefined') return
    const root = scrollParent(strip)
    const byNode = new Map<Element, number>()
    for (const [num, node] of pageNodesRef.current) byNode.set(node, num)
    const heights = new Map<number, number>()

    const nearObs = new IntersectionObserver(
      entries => {
        setNearPages(prev => {
          const next = new Set(prev)
          for (const entry of entries) {
            const num = byNode.get(entry.target)
            if (num === undefined) continue
            if (entry.isIntersecting) next.add(num)
            else next.delete(num)
          }
          return next
        })
      },
      { root, rootMargin: NEAR_MARGIN },
    )

    const visObs = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const num = byNode.get(entry.target)
          if (num !== undefined) heights.set(num, entry.intersectionRect.height)
        }
        setCurrent(mostVisible(heights))
      },
      { root, threshold: VISIBLE_STEPS },
    )

    for (const node of byNode.keys()) {
      nearObs.observe(node)
      visObs.observe(node)
    }

    return () => {
      nearObs.disconnect()
      visObs.disconnect()
    }
  }, [pdfDoc.numPages])

  const width = Math.max(1, Math.floor(room * zoom))
  const zoomOut = () => setZoom(z => [...ZOOM_STEPS].reverse().find(s => s < z) ?? ZOOM_STEPS[0]!)
  const zoomIn = () => setZoom(z => ZOOM_STEPS.find(s => s > z) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]!)

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div ref={stripRef} style={{ overflowX: 'auto', padding: 12 }}>
        <div style={{ display: 'flex', width: 'fit-content', minWidth: '100%', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          {Array.from({ length: pdfDoc.numPages }, (_, index) => {
            const num = index + 1
            return (
              <PdfPageView
                key={num}
                document={pdfDoc}
                number={num}
                width={width}
                initialShape={shape}
                near={nearPages.has(num)}
                onElement={onElement}
              />
            )
          })}
        </div>
      </div>
      <div
        style={{
          position: 'sticky',
          bottom: 12,
          marginBottom: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          alignSelf: 'center',
          borderRadius: 8,
          backgroundColor: tokens.backgroundElevated,
          border: `1px solid ${tokens.borderColor}`,
          padding: '4px 4px 4px 12px',
          boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
        }}
      >
        <span
          aria-label={`Page ${current} of ${pdfDoc.numPages}`}
          style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', color: tokens.colorMuted, marginRight: 4 }}
        >
          {current} / {pdfDoc.numPages}
        </span>
        <IconButton size="sm" label="Zoom out" title="Zoom out" icon={<Icon node={Minus} size={14} />} onClick={zoomOut} />
        <Button size="sm" variant="ghost" title="Reset zoom" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </Button>
        <IconButton size="sm" label="Zoom in" title="Zoom in" icon={<Icon node={Plus} size={14} />} onClick={zoomIn} />
      </div>
    </div>
  )
}

function PdfFileView({ file }: { file: OpenFile }) {
  const { tokens } = useSandTheme()
  const [state, setState] = useState<Opening>({ kind: 'opening' })

  useEffect(() => {
    setState({ kind: 'opening' })
    const opening = openPdf(file)
    let active = true
    opening.opened.then(
      opened => {
        if (active) setState({ kind: 'ready', ...opened })
      },
      (error: unknown) => {
        if (active) setState({ kind: 'failed', error: openProblem(error) })
      },
    )
    return () => {
      active = false
      opening.close()
    }
  }, [file])

  if (state.kind === 'ready') return <PdfReadingView document={state.document} shape={state.shape} />
  if (state.kind === 'failed') return <EmptyState title={state.error} />
  return <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading PDF…</div>
}

const pdfView = (file: OpenFile) => <PdfFileView file={file} />

export { pdfView }
