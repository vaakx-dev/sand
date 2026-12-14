import type { MarkdownSize } from './contract'
import { element } from './integrations/dom'

export type Inline = Node | string
export type Align = 'left' | 'center' | 'right'
export type Emphasis = 'em' | 'strong' | 'del'

const block = 'prose-block'
const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const
const HEADING_LOOKS: Record<MarkdownSize, string> = {
  reading: 'prose-heading',
  compact: 'prose-heading-compact',
}
const alignments: Record<Align, string> = { left: 'text-left', center: 'text-center', right: 'text-right' }

export const paragraph = (children: Inline[]) => element('p', block, children)
export const heading = (level: number, children: Inline[], size: MarkdownSize = 'reading') => element(headings[level - 1] ?? 'h6', HEADING_LOOKS[size], children)
export const thematicBreak = () => element('hr', block)
export const blockquote = (children: Node[]) => element('blockquote', block, children)

export const listBlock = (ordered: boolean, start: number, tasks: boolean, items: HTMLElement[]) => {
  const indent = tasks ? `${block} prose-tasks` : block
  if (!ordered) return element('ul', indent, items)
  const list = element('ol', indent, items)
  if (start !== 1) list.start = start
  return list
}

export const listItem = (children: Node[]) => element('li', '', children)
export const taskItem = (done: boolean, children: Node[]) => element('li', 'list-none', [element('span', 'mr-2 text-neutral-500', [done ? '☑' : '☐']), ...children])

export const tableCell = (head: boolean, align: Align | undefined, children: Inline[]) => {
  const text = children.map(child => (typeof child === 'string' ? child : child.textContent)).join('')
  const width = text.length <= 32 ? 'whitespace-nowrap' : 'min-w-64'
  return element(head ? 'th' : 'td', `${width} ${alignments[align ?? 'left']}`, children)
}

export const tableBlock = (head: HTMLElement[], rows: HTMLElement[][]) => {
  const header = element('thead', '', [element('tr', '', head)])
  const body = element('tbody', '', rows.map(cells => element('tr', '', cells)))
  return element('div', `${block} overflow-auto`, [element('table', 'prose-table', [header, body])])
}

export const inlineCode = (value: string, error?: string) => {
  const code = element('code', `prose-code${error ? ' text-danger-400' : ''}`, [value])
  if (error) code.title = error
  return code
}

export const lineBreak = () => element('br', '')
const emphasisLook = { strong: 'font-semibold', del: 'text-neutral-500', em: '' }
export const emphasis = (kind: Emphasis, children: Inline[]) => element(kind, emphasisLook[kind], children)

export const anchor = (href: string, title: string | undefined, children: Inline[]) => {
  const link = element('a', 'underline hover:text-neutral-400', children)
  link.href = href
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  if (title) link.title = title
  return link
}

export const linkLabel = (href: string, children: Inline[]) => {
  const label = labelText(children)
  label.title = href
  return label
}
export const labelText = (children: Inline[]) => element('span', '', children)
