import { EmptyState, useSandTheme } from '@sand/ui'
import { errorMessage } from '@sand/util'
import { type PageViewport, type PDFDocumentProxy, type PDFPageProxy, RenderingCancelledException, type RenderTask } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'

const MAX_CANVAS_PIXELS = 8 * 1024 * 1024

const pixelRatio = ({ width, height }: PageViewport) => Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (width * height)))

export function PdfPageView({
  document: pdfDoc,
  number,
  width,
  initialShape,
  near,
  onElement,
}: {
  document: PDFDocumentProxy
  number: number
  width: number
  initialShape: number
  near: boolean
  onElement: (number: number, node: HTMLDivElement | null) => void
}) {
  const { tokens } = useSandTheme()
  const [shape, setShape] = useState(initialShape)
  const [error, setError] = useState<string | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<PDFPageProxy | undefined>(undefined)

  useEffect(() => {
    onElement(number, hostRef.current)
    return () => onElement(number, null)
  }, [number, onElement])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    if (!near || width <= 0) {
      host.replaceChildren()
      pageRef.current?.cleanup()
      setError(null)
      return
    }

    let stopped = false
    let task: RenderTask | undefined
    setError(null)

    const paint = async () => {
      const loaded = (pageRef.current ??= await pdfDoc.getPage(number))
      if (stopped) return
      const natural = loaded.getViewport({ scale: 1 })
      setShape(natural.height / natural.width)
      const viewport = loaded.getViewport({ scale: width / natural.width })
      const ratio = pixelRatio(viewport)
      const canvas = window.document.createElement('canvas')
      canvas.width = Math.floor(viewport.width * ratio)
      canvas.height = Math.floor(viewport.height * ratio)
      canvas.style.cssText = 'pointer-events:none;position:absolute;inset:0;width:100%;height:100%'
      task = loaded.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
      await task.promise
      if (stopped) return
      host.replaceChildren(canvas)
    }

    paint().catch((err: unknown) => {
      if (stopped || err instanceof RenderingCancelledException) return
      setError(`Couldn't draw page ${number}: ${errorMessage(err)}`)
    })

    return () => {
      stopped = true
      task?.cancel()
    }
  }, [pdfDoc, number, width, near])

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={`Page ${number}`}
      style={{
        position: 'relative',
        flexShrink: 0,
        overflow: 'hidden',
        backgroundColor: tokens.backgroundElevated,
        border: `1px solid ${tokens.borderColor}`,
        width: `${width}px`,
        height: `${Math.round(width * shape)}px`,
      }}
    >
      {error ? <EmptyState title={error} /> : null}
    </div>
  )
}
