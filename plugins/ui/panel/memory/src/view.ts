import type { Markdown } from '@sand/markdown/contract'
import { markdownLimit, type MemoryDoc } from '@sand/memory/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild } from '@vaakx-dev/vrui'

interface ViewParts {
  kit: Kit
  markdown: Markdown
  doc(): MemoryDoc | undefined
  about: string
  save(doc: MemoryDoc): Promise<unknown>
}

const written = ({ markdown }: ViewParts) => (text: string) => div(...markdown.nodes(text, { size: 'compact' }))

const memoryBlock = (parts: ViewParts) => {
  let base = ''
  return parts.kit.editable({
    title: 'Memory',
    note: parts.about,
    text: () => parts.doc()?.text ?? '',
    view: written(parts),
    empty: 'Nothing remembered yet.',
    onEdit: () => {
      base = parts.doc()?.etag ?? ''
    },
    save: text => parts.save({ text, etag: base }),
    rows: 16,
    maxLength: markdownLimit,
    placeholder: 'One entry per line, like "- deploys: Staging goes first."',
  })
}

const memoryView = (parts: ViewParts) =>
  div(
    { class: 'flex min-w-0 flex-col gap-6 p-4' },
    dynamicChild(
      derive(() => parts.doc() !== undefined),
      loaded => (loaded ? memoryBlock(parts) : parts.kit.loadingState()),
    ),
  )

export { memoryView }
