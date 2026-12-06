import type { DiffPatch } from '@sand/git-diff/contract'
import type { Markdown } from '@sand/markdown/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { div, dynamicChild, type Sig } from '@vaakx-dev/vrui'
import { highlighter } from '../patch/highlight'
import type { DiffLine } from '../patch/line'
import { patchRows } from '../patch/rows'
import { inset } from './inset'
import { unifiedRows } from './rows'

const note = (kit: Kit, text: string) => inset(kit.emptyState({ text }))

const linesView = (kit: Kit, markdown: Sig<Markdown | undefined>, path: string, lines: DiffLine[]) =>
  div(
    { class: 'font-mono text-xs' },
    dynamicChild(markdown, found => unifiedRows(kit, lines, highlighter(found, path))),
  )

export const fileView = (kit: Kit, markdown: Sig<Markdown | undefined>, patch: DiffPatch) => {
  if (patch.tooLarge) return note(kit, 'This diff is too large to show')
  if (patch.binary) return note(kit, 'Binary file')
  const lines = patchRows(patch)
  if (!lines.length) return note(kit, patch.from ? 'Renamed without changes' : 'No line changes')
  return linesView(kit, markdown, patch.path, lines)
}
