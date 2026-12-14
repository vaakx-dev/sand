import { reactView, slot } from '@sand/web-client/web/contract'
import type { ToolRenderer, ToolView, ToolViews } from '../../contract'
import type { Kit } from '@sand/ui-kit/contract'
import { grouped, plural, tildeHome } from '@sand/util'
import type { HybridContent as Child } from '@sand/ui'

const shownRows = 200
const match = /^(.*?):(\d+)([:-]) (.*)$/
const contextMark = '-'
const contextGap = '--'

const marked = (text: string, pattern: RegExp | undefined): Child[] => {
  if (!pattern) return [text]
  const parts: Child[] = []
  let last = 0
  for (const found of text.matchAll(pattern)) {
    if (!found[0]) break
    parts.push(text.slice(last, found.index), <mark className="bg-accent-500/25 text-neutral-100">{slot(found[0])}</mark>)
    last = found.index + found[0].length
  }
  return [...parts, text.slice(last)]
}

const regex = (tool: ToolView, { field }: ToolViews) => {
  try {
    return new RegExp(field(tool.call.input, 'pattern'), field(tool.call.input, 'ignore_case') === 'true' ? 'gi' : 'g')
  } catch {
    return undefined
  }
}

const output = (tool: ToolView, { resultText }: ToolViews) => {
  const all = resultText(tool.result).split('\n').filter(Boolean)
  return { rows: all.filter(row => !row.startsWith('…') && row !== contextGap), stop: all.find(row => row.startsWith('…')) }
}

const listsFiles = (tool: ToolView, { field }: ToolViews) => ['files', 'count'].includes(field(tool.call.input, 'output'))

const isMatch = (row: string) => match.exec(row)?.[3] === ':'

const pathView = (file: string) => {
  const path = tildeHome(file)
  const cut = path.lastIndexOf('/') + 1
  return (
    <div className="font-sans wrap-anywhere text-neutral-100">
      <span className="text-neutral-500">{slot(path.slice(0, cut))}</span>
      {slot(path.slice(cut))}
    </div>
  )
}

const hitText = (text: string, pattern: RegExp | undefined) => <span className="text-neutral-400 wrap-anywhere">{slot(marked(text, pattern))}</span>

const contextText = (text: string) => <span className="text-neutral-500 wrap-anywhere">{slot(text)}</span>

const hitRow = (line: string, text: Child) => (
  <div className="flex gap-2">
    <span className="min-w-8 shrink-0 text-right text-neutral-600 select-none">{slot(line)}</span>
    {slot(text)}
  </div>
)

const matches = (tool: ToolView, views: ToolViews) => {
  const pattern = regex(tool, views)
  const files = new Map<string, Child[]>()
  const loose: Child[] = []
  for (const row of output(tool, views).rows.slice(0, shownRows)) {
    const found = match.exec(row)
    if (!found) {
      loose.push(<div className="mt-2 text-neutral-500 wrap-anywhere">{slot(row)}</div>)
      continue
    }
    const [, file = '', line = '', mark = '', text = ''] = found
    grouped(files, file, () => []).push(hitRow(line, mark === contextMark ? contextText(text) : hitText(text, pattern)))
  }
  return [
    ...[...files].map(([file, hits]) => (
      <div className="mt-3 first:mt-0">
        <div className="mb-1 font-medium">{slot(pathView(file))}</div>
        {slot(hits)}
      </div>
    )),
    ...loose,
  ]
}

const fileRows = (tool: ToolView, views: ToolViews) => output(tool, views).rows.slice(0, shownRows).join('\n')

const empty = (tool: ToolView, { resultText }: ToolViews) => /^No (matches|files found)$/.test(resultText(tool.result))

const box = ({ codeBlock, fold, metaLine }: Kit, tool: ToolView, content: Child, views: ToolViews) => {
  const { rows, stop } = output(tool, views)
  const hidden = rows.length - shownRows
  return (
    <div>
      {slot(fold({ lines: Math.min(rows.length, shownRows) }, codeBlock({}, reactView(<>{slot(content)}</>))))}
      {slot(hidden > 0 && views.truncatedNote(hidden, 'after'))}
      {slot(stop && <div className="mt-1 flex">{slot(metaLine(stop))}</div>)}
    </div>
  )
}

const body = (kit: Kit, tool: ToolView, content: () => Child, none: string, views: ToolViews) => {
  if (!tool.result) return undefined
  if (tool.result.isError) return views.errorBody(tool)
  if (empty(tool, views)) return <div className="flex">{slot(kit.metaLine(none))}</div>
  return box(kit, tool, content(), views)
}

export const grepRenderer = (kit: Kit, views: ToolViews): ToolRenderer => ({
  icon: 'grep',
  verb: 'Searched',
  activeVerb: 'Searching',
  label(tool) {
    const { input } = tool.call
    const where = [views.field(input, 'path'), views.field(input, 'glob')].filter(Boolean).join(' ')
    return `${views.field(input, 'pattern')}${where ? `  in ${where}` : ''}`
  },
  meta(tool) {
    if (!tool.result || tool.result.isError) return ''
    if (empty(tool, views)) return 'no matches'
    const { rows } = output(tool, views)
    if (listsFiles(tool, views)) return plural(rows.length, 'file')
    const count = rows.filter(isMatch).length
    return count === 1 ? '1 match' : `${count} matches`
  },
  copy: tool => views.field(tool.call.input, 'pattern'),
  body: tool => body(kit, tool, () => (listsFiles(tool, views) ? fileRows(tool, views) : matches(tool, views)), 'No matches', views),
})

export const globRenderer = (kit: Kit, views: ToolViews): ToolRenderer => ({
  icon: 'search',
  verb: 'Listed',
  activeVerb: 'Listing',
  label: tool => [views.field(tool.call.input, 'pattern'), views.field(tool.call.input, 'path')].filter(Boolean).join('  in '),
  meta(tool) {
    if (!tool.result || tool.result.isError) return ''
    if (empty(tool, views)) return 'no files'
    return plural(output(tool, views).rows.length, 'file')
  },
  copy: tool => views.field(tool.call.input, 'pattern'),
  body: tool => body(kit, tool, () => fileRows(tool, views), 'No files', views),
})
