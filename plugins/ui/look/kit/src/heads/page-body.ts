import { div, type Child, type Props } from '@vaakx-dev/vrui'
import { stableGutter } from '../scroll/gutter'

export const bodyColumn = 'ui-page-column mx-auto w-full px-4 sm:px-6'

export const pageBody = ({ class: extra, ...props }: Props<HTMLDivElement>, ...children: Child[]) =>
  div(
    { style: stableGutter, ...props, class: ['min-h-0 flex-1 overflow-auto overscroll-contain', extra] },
    div(
      { class: [bodyColumn, 'pt-4 pb-8 sm:pt-5 sm:pb-12'] },
      div({ class: 'flex min-w-0 flex-col gap-5' }, ...children),
    ),
  )
