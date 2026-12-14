import { reactView, slot } from '@sand/web-client/web/contract'
import type { Markdown } from '@sand/markdown/contract'
import type { ToolRenderer, ToolView, ToolViews } from '../../contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'

const shownLines = 120
const numbered = /^\s*(\d+)\t(.*)$/
const EMPTY_FOLDER = 'Empty folder'

const parse = (tool: ToolView, { resultText }: ToolViews) => {
  const rows = resultText(tool.result).split('\n')
  const lines = rows.flatMap(row => {
    const [, number, text] = numbered.exec(row) ?? []
    return number === undefined ? [] : [{ number, text: text ?? '' }]
  })
  const last = rows.at(-1)
  const tail = last?.startsWith('…') ? last : undefined
  const items = lines.length ? [] : rows.filter(row => row && row !== tail)
  return { lines, items, tail }
}

const hiddenNote = ({ metaLine }: Kit, capped: number, tail: string | undefined, views: ToolViews) => {
  const cut = Number(/\d+/.exec(tail ?? '')?.[0])
  if (tail && Number.isNaN(cut)) return <div className="mt-1 flex">{slot(metaLine(tail))}</div>
  const total = Math.max(capped, 0) + (tail ? cut : 0)
  return total > 0 && views.truncatedNote(total, 'after')
}

const language = (path: string) => /\.(\w+)$/.exec(path)?.[1] ?? ''

const media = (tool: ToolView) => tool.result?.content.find(block => block.type !== 'text')

const emptyFolder = (tool: ToolView, { resultText }: ToolViews) => resultText(tool.result) === EMPTY_FOLDER

const folder = (kit: Kit, items: string[], tail: string | undefined, views: ToolViews) => {
  const shown = items.slice(0, shownLines)
  return (
    <div>
      {slot(kit.fold({ lines: shown.length }, kit.codeBlock({}, shown.join('\n'))))}
      {slot(hiddenNote(kit, items.length - shownLines, tail, views))}
    </div>
  )
}

const code = (kit: Kit, tool: ToolView, views: ToolViews, highlight: Markdown['highlight'] | undefined) => {
  const { lines, items, tail } = parse(tool, views)
  if (items.length) return folder(kit, items, tail, views)
  const shown = lines.slice(0, shownLines)
  const text = shown.map(line => line.text).join('\n')
  return (
    <div>
      {slot(
        kit.fold(
          { lines: shown.length },
          kit.codeBlock(
            { class: 'flex gap-3 whitespace-pre' },
            reactView(<span className="shrink-0 select-none text-right text-neutral-500">{slot(shown.map(line => line.number).join('\n'))}</span>),
            reactView(<span>{slot(highlight ? highlight(text, language(views.field(tool.call.input, 'path'))) : text)}</span>),
          ),
        ),
      )}
      {slot(hiddenNote(kit, lines.length - shownLines, tail, views))}
    </div>
  )
}

export const readRenderer = (kit: Kit, views: ToolViews, highlight: Markdown['highlight'] | undefined): ToolRenderer => ({
  icon: 'file-text',
  verb: 'Read',
  activeVerb: 'Reading',
  label(tool) {
    const { input } = tool.call
    const offset = views.field(input, 'offset')
    return views.field(input, 'path') + (offset ? `:${offset}` : '')
  },
  meta(tool) {
    if (!tool.result || tool.result.isError) return ''
    const found = media(tool)
    if (found) return found.type === 'image' ? 'image' : 'document'
    if (emptyFolder(tool, views)) return 'empty folder'
    const { lines, items } = parse(tool, views)
    return items.length ? plural(items.length, 'item') : plural(lines.length, 'line')
  },
  copy: tool => views.field(tool.call.input, 'path'),
  body(tool) {
    if (!tool.result) return undefined
    if (tool.result.isError) return views.errorBody(tool)
    if (emptyFolder(tool, views)) return undefined
    const found = media(tool)
    if (found?.type === 'image') return <div>{slot(views.image(found, tool.thread, { class: 'block max-h-80 max-w-full rounded-md', maxHeight: 320 }))}</div>
    if (found) return <div className="flex">{slot(kit.metaLine(found.name ?? 'document'))}</div>
    return code(kit, tool, views, highlight)
  },
})
