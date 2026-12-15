import type { MarkdownFiles } from '@sand/markdown/contract'
import type { OpenFile } from '../contract'

export function linkFor(label: (Node | string)[], mention: string, open: () => void) {
  const link = document.createElement('button')
  link.type = 'button'
  link.className = 'inline cursor-pointer rounded-md underline hover:text-neutral-400'
  link.title = `Open ${mention}`
  link.dataset.file = mention
  link.addEventListener('click', open)
  link.append(...label)
  return link
}

export const markdownLinks = (file: OpenFile): MarkdownFiles => ({
  link(target, label) {
    const open = file.link(target)
    return open ? linkFor(label, target, open) : undefined
  },
  mention: () => undefined,
})
