import type { MarkdownSize } from './contract'
import { a, div, el, em, h1, h2, h3, h4, h5, h6, li, ol, p, span, strong, table, tbody, td, th, thead, tr, ul } from '@vaakx-dev/vrui'

export type Inline = Node | string

export type Align = 'left' | 'center' | 'right'

export type Emphasis = 'em' | 'strong' | 'del'

const block = 'prose-block'

const headings = [h1, h2, h3, h4, h5, h6]

const HEADING_LOOKS: Record<MarkdownSize, string> = {
  reading: 'prose-heading',
  compact: 'prose-heading-compact',
}

const alignments: Record<Align, string> = { left: 'text-left', center: 'text-center', right: 'text-right' }

export const paragraph = (children: Inline[]) => p({ class: block }, children)

export const heading = (level: number, children: Inline[], size: MarkdownSize = 'reading') => {
  const tag = headings[level - 1] ?? h6
  return tag({ class: HEADING_LOOKS[size] }, children)
}

export const thematicBreak = () => el('hr', { class: block })

export const blockquote = (children: Node[]) => el('blockquote', { class: block }, children)

export const listBlock = (ordered: boolean, start: number, tasks: boolean, items: HTMLElement[]) => {
  const indent = [block, tasks && 'prose-tasks']
  return ordered ? ol({ class: indent, ...(start !== 1 && { start }) }, items) : ul({ class: indent }, items)
}

export const listItem = (children: Node[]) => li(children)

export const taskItem = (done: boolean, children: Node[]) =>
  li({ class: 'list-none' }, span({ class: 'mr-2 text-neutral-500' }, done ? '☑' : '☐'), children)

const cellText = (children: Inline[]) => children.map(child => (typeof child === 'string' ? child : child.textContent)).join('')

const cellWidth = (children: Inline[]) => (cellText(children).length <= 32 ? 'whitespace-nowrap' : 'min-w-64')

export const tableCell = (head: boolean, align: Align | undefined, children: Inline[]) =>
  (head ? th : td)(
    { class: [cellWidth(children), alignments[align ?? 'left']] },
    children,
  )

export const tableBlock = (head: HTMLElement[], rows: HTMLElement[][]) =>
  div({ class: [block, 'overflow-auto'] }, table({ class: 'prose-table' }, thead(tr(head)), tbody(rows.map(cells => tr(cells)))))

export const inlineCode = (value: string, error?: string) =>
  el('code', { class: ['prose-code', error && 'text-danger-400'], ...(error && { title: error }) }, value)

export const lineBreak = () => el('br')

export const emphasis = (kind: Emphasis, children: Inline[]) => {
  if (kind === 'strong') return strong({ class: 'font-semibold' }, children)
  if (kind === 'del') return el('del', { class: 'text-neutral-500' }, children)
  return em(children)
}

export const anchor = (href: string, title: string | undefined, children: Inline[]) =>
  a({ class: 'underline hover:text-neutral-400', href, target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer', ...(title && { title }) }, children)

export const linkLabel = (href: string, children: Inline[]) => span({ title: href }, children)

export const labelText = (children: Inline[]) => span(children)
