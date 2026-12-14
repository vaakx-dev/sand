import type { Markdown } from '@sand/markdown/contract'
import { Button, DomBridge, EmptyState, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import { bytes, plural } from '@sand/util'
import { useCallback } from 'react'
import type { OpenFile } from '../../../contract'
import { htmlProblem } from './html'
import { HtmlFrame } from './integrations/frame'
import { NearView } from './near'
import { type Cell, type Notebook, type Output, parseNotebook, type Shown } from './notebook'

interface Parts {
  kit: Kit
  markdown: Markdown | undefined
}

interface Place {
  parts: Parts
  file: OpenFile
  notebook: Notebook
}

const MAX_NOTEBOOK_BYTES = 32 * 1024 * 1024
const SHOWN_LINES = 2_000
const LINE_PX = 18
const OUTPUT_PX = 160

function OutputText({ text, color }: { text: string; color: string }) {
  const { tokens } = useSandTheme()
  const lines = text.replace(/\n$/, '').split('\n')
  const hidden = lines.length - SHOWN_LINES
  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
      <pre
        style={{
          margin: 0,
          overflowX: 'auto',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          fontSize: 12,
          whiteSpace: 'pre',
          color,
        }}
      >
        {lines.slice(0, SHOWN_LINES).join('\n')}
      </pre>
      {hidden > 0 ? <div style={{ fontSize: 12, color: tokens.colorMuted }}>{hidden} more lines not shown</div> : null}
    </div>
  )
}

function MarkdownBlock({ place, source, images = new Map<string, string>() }: { place: Place; source: string; images?: Map<string, string> }) {
  const { tokens } = useSandTheme()
  const mount = useCallback(
    (host: HTMLDivElement) => {
      if (!place.parts.markdown) return
      const files = { link: (target: string, label: (Node | string)[]) => place.file.link(target, label), mention: () => undefined }
      const image = (src: string, alt: string) => {
        const attached = src.startsWith('attachment:') ? images.get(src.slice('attachment:'.length)) : undefined
        if (!attached) return undefined
        const node = document.createElement('img')
        node.src = attached
        node.alt = alt
        node.style.cssText = 'max-width:100%;border-radius:6px'
        return node
      }
      const nodes = place.parts.markdown.nodes(source, { files, image, size: 'reading' })
      host.replaceChildren(...nodes)
      return () => host.replaceChildren()
    },
    [place, source, images],
  )

  if (!place.parts.markdown) return <OutputText text={source} color={tokens.color} />
  return <DomBridge mount={mount} style={{ minWidth: 0, color: tokens.color, fontSize: 14, lineHeight: 1.6 }} />
}

function OutputView({ place, output }: { place: Place; output: Output }) {
  const { tokens } = useSandTheme()
  switch (output.kind) {
    case 'text':
      return <OutputText text={output.text} color={output.stream === 'stderr' ? tokens.warning : tokens.color} />
    case 'error':
      return (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, fontWeight: 500, color: tokens.danger }}>{output.title}</div>
          {output.trace ? <OutputText text={output.trace} color={tokens.colorMuted} /> : null}
        </div>
      )
    case 'image':
      return <img src={output.src} alt="Output" style={{ maxWidth: '100%', alignSelf: 'flex-start', borderRadius: 6 }} />
    case 'html': {
      const problem = htmlProblem(output.html)
      if (problem) {
        return (
          <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 12, color: tokens.colorMuted }}>{problem}</div>
            {output.fallback.trim() ? <OutputText text={output.fallback} color={tokens.color} /> : null}
          </div>
        )
      }
      return <NearView estimatePx={OUTPUT_PX} render={() => <HtmlFrame html={output.html} title={`Output of ${place.file.name}`} />} />
    }
    case 'markdown':
      return <MarkdownBlock place={place} source={output.text} />
    case 'refused':
      return (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, color: tokens.colorMuted }}>{output.note}</div>
          {output.fallback.trim() ? <OutputText text={output.fallback} color={tokens.color} /> : null}
        </div>
      )
  }
}

function CodeCellView({ place, cell }: { place: Place; cell: Extract<Cell, { kind: 'code' }> }) {
  const { tokens } = useSandTheme()
  const { kit, markdown } = place.parts
  const mountCode = useCallback(
    (host: HTMLDivElement) => {
      const pre = document.createElement('pre')
      pre.style.cssText = 'margin:0;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;white-space:pre'
      if (markdown) pre.append(...markdown.highlight(cell.source, place.notebook.language))
      else pre.textContent = cell.source
      host.replaceChildren(pre)
      return () => host.replaceChildren()
    },
    [markdown, cell.source, place.notebook.language],
  )

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 8 }}>
      <div style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 11, color: tokens.colorMuted }}>
        In [{cell.count ?? ' '}]
      </div>
      <div
        style={{
          position: 'relative',
          borderRadius: 6,
          border: `1px solid ${tokens.borderColor}`,
          backgroundColor: tokens.backgroundElevated,
          padding: 12,
        }}
      >
        <div style={{ position: 'absolute', top: 6, right: 6 }}>
          <Button size="sm" variant="ghost" onClick={() => kit.copyText(cell.source)}>
            Copy
          </Button>
        </div>
        <DomBridge mount={mountCode} style={{ color: tokens.color }} />
      </div>
      {cell.outputs.map((shown, idx) => (
        <div key={idx} style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
          {shown.count !== null ? (
            <div style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 11, color: tokens.colorMuted }}>
              Out [{shown.count}]
            </div>
          ) : null}
          <OutputView place={place} output={shown.output} />
        </div>
      ))}
    </div>
  )
}

function CellView({ place, cell }: { place: Place; cell: Cell }) {
  const { tokens } = useSandTheme()
  switch (cell.kind) {
    case 'markdown':
      return <MarkdownBlock place={place} source={cell.source} images={cell.images} />
    case 'code':
      return <CodeCellView place={place} cell={cell} />
    case 'raw':
      return <OutputText text={cell.source} color={tokens.colorMuted} />
  }
}

const linesPx = (text: string) => Math.min(text.split('\n').length, SHOWN_LINES) * LINE_PX

const outputPx = ({ output }: Shown) => {
  switch (output.kind) {
    case 'text':
      return linesPx(output.text)
    case 'error':
      return linesPx(output.trace) + LINE_PX
    default:
      return OUTPUT_PX
  }
}

const estimatePx = (cell: Cell) => {
  const sourcePx = linesPx(cell.source)
  return cell.kind === 'code' ? sourcePx + 2 * LINE_PX + cell.outputs.reduce((total, shown) => total + outputPx(shown), 0) : sourcePx
}

const summary = ({ kernel, cells }: Notebook) => [kernel, plural(cells.length, 'cell')].filter(Boolean).join(' · ')

function NotebookDocumentView({ place }: { place: Place }) {
  const { tokens } = useSandTheme()
  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 20, padding: 16 }}>
      <div style={{ fontSize: 12, color: tokens.colorMuted }}>{summary(place.notebook)}</div>
      {place.notebook.cells.length === 0 ? <EmptyState title="This notebook has no cells." /> : null}
      {place.notebook.cells.map((cell, idx) => (
        <NearView key={idx} estimatePx={estimatePx(cell)} render={() => <CellView place={place} cell={cell} />} />
      ))}
    </div>
  )
}

const notebookView = async (parts: Parts, file: OpenFile) => {
  if (file.size > MAX_NOTEBOOK_BYTES) throw new Error(`notebooks up to ${bytes(MAX_NOTEBOOK_BYTES)} can be shown, and this one is ${bytes(file.size)}`)
  const notebook = parseNotebook(await file.content())
  return <NotebookDocumentView place={{ parts, file, notebook }} />
}

export { notebookView, type Parts }
