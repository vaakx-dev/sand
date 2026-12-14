import { useSandTheme } from '@sand/ui'
import { useEffect, useRef, useState } from 'react'

const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"

const pageStyle = (frame: HTMLElement) => {
  const style = getComputedStyle(frame)
  return [
    `:root{color-scheme:${style.colorScheme}}`,
    `html{overflow-y:hidden;color:${style.color};font:${style.fontSize}/1.5 ${style.fontFamily}}`,
    'body{margin:0;overflow-x:auto;overflow-wrap:anywhere}',
    'table{border-collapse:collapse;font-variant-numeric:tabular-nums}',
    'th,td{padding:4px 8px;text-align:right;border:1px solid color-mix(in srgb,currentColor 18%,transparent)}',
    'tbody tr:nth-child(odd){background:color-mix(in srgb,currentColor 5%,transparent)}',
    'img{max-width:100%;height:auto}',
    'a{color:inherit}',
  ].join('')
}

const page = (html: string, frame: HTMLElement) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><base target="_blank"><style>${pageStyle(frame)}</style></head><body>${html}</body></html>`

export function HtmlFrame({ html, title }: { html: string; title: string }) {
  const { tokens } = useSandTheme()
  const [source, setSource] = useState('')
  const [heightPx, setHeightPx] = useState(0)
  const frameRef = useRef<HTMLIFrameElement | null>(null)

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    frame.sandbox.value = 'allow-same-origin'
    const measure = () => {
      const body = frame.contentDocument?.body
      if (body) setHeightPx(Math.ceil(body.getBoundingClientRect().height))
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
    ro?.observe(frame)
    frame.addEventListener('load', measure)
    setSource(page(html, frame))
    return () => {
      ro?.disconnect()
      frame.removeEventListener('load', measure)
    }
  }, [html])

  return (
    <iframe
      ref={frameRef}
      title={title}
      srcDoc={source}
      style={{
        display: 'block',
        width: '100%',
        border: 'none',
        fontSize: 12,
        color: tokens.color,
        height: `${heightPx}px`,
      }}
    />
  )
}
