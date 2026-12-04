import type { Kit } from '@sand/ui-kit/contract'
import { div } from '@vaakx-dev/vrui'
import type { Highlight } from '../patch/highlight'
import type { DiffLine } from '../patch/line'

export const unifiedRows = (kit: Kit, lines: DiffLine[], highlight: Highlight | undefined) =>
  div(
    { class: 'scrollbars-thin overflow-x-auto' },
    div({ class: 'w-max min-w-full' }, lines.map(line => kit.diffRow(line, highlight, { numbers: 'both' }))),
  )
