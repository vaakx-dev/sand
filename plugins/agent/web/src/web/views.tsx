import { slot, reactView } from '@sand/web-client/web/contract'
import type { ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'
import { plural } from '@sand/util'

interface Link {
  title: string
  url: string
}

const EXCERPT_PARAGRAPHS = 3

function linkOf(block: string): Link[] {
  const [first = '', second = ''] = block.split('\n')
  const title = /^\d+\. (.*)$/.exec(first)?.[1]
  const url = second.trim()
  return title && URL.canParse(url) ? [{ title, url }] : []
}

function done(tool: ToolView): boolean {
  return Boolean(tool.result && !tool.result.isError)
}

function linkRow({ title, url }: Link) {
  return reactView(
    <div className="min-w-0">
      <a className="block truncate text-neutral-100 no-underline hover:underline" href={url} target="_blank" rel="noopener noreferrer">
        {title}
      </a>
      <div className="truncate text-neutral-500">{url}</div>
    </div>,
  )
}

function searchView(views: ToolViews): ToolRenderer {
  const links = (tool: ToolView) => (done(tool) ? views.resultText(tool.result).split('\n\n').flatMap(linkOf) : [])
  return {
    icon: 'search',
    verb: 'Searched the web for',
    activeVerb: 'Searching the web for',
    label: tool => views.field(tool.call.input, 'query'),
    meta: tool => (done(tool) ? plural(links(tool).length, 'result') : ''),
    copy: tool => views.field(tool.call.input, 'query'),
    body(tool) {
      if (tool.result?.isError) return views.errorBody(tool)
      const rows = links(tool)
      return rows.length ? reactView(<div className="flex max-h-96 flex-col gap-2 overflow-auto text-xs">{slot(rows.map(linkRow))}</div>) : undefined
    },
  }
}

function page(text: string) {
  const [head = '', ...rest] = text.split('\n\n')
  const paragraphs = rest.filter(part => part.trim())
  return {
    title: /^Title: (.*)$/m.exec(head)?.[1],
    shown: paragraphs.slice(0, EXCERPT_PARAGRAPHS),
    hidden: Math.max(0, paragraphs.length - EXCERPT_PARAGRAPHS),
  }
}

function fetchView(views: ToolViews): ToolRenderer {
  return {
    icon: 'globe',
    verb: 'Fetched',
    activeVerb: 'Fetching',
    label: tool => views.field(tool.call.input, 'url').replace(/^https?:\/\//, ''),
    meta: () => '',
    copy: tool => views.field(tool.call.input, 'url'),
    body(tool) {
      if (!tool.result) return undefined
      if (tool.result.isError) return views.errorBody(tool)
      const { title, shown, hidden } = page(views.resultText(tool.result))
      return reactView(
        <div className="text-sm text-neutral-400">
          {slot(title && <div className="mb-1 font-semibold text-neutral-100">{title}</div>)}
          {slot(shown.map(part => reactView(<p className="mb-2 whitespace-pre-line wrap-anywhere">{part}</p>)))}
          {slot(hidden > 0 && <div className="text-xs text-neutral-500">{`${plural(hidden, 'more paragraph')} not shown`}</div>)}
        </div>,
      )
    },
  }
}

export { fetchView, searchView }
