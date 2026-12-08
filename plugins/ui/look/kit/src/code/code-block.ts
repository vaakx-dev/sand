import { div, el, read, span, type Child, type MaybeReactive, type Props } from '@vaakx-dev/vrui'
import { copyButton } from '../buttons/copy'

export type CodeBlockProps = Props<HTMLPreElement> & {
  copy?: () => string
  language?: string
  danger?: MaybeReactive<boolean>
}

const codeHeader = (language: string | undefined, copy: (() => string) | undefined) =>
  div(
    { class: 'flex items-center justify-between gap-2 border-b border-neutral-700 px-3 py-1' },
    span({ class: 'ui-section-meta min-w-0 truncate font-mono text-neutral-400' }, language || ''),
    copy ? copyButton({ text: copy, label: 'Copy', surface: 'raised', size: 'sm', disabled: () => !copy() }) : null,
  )

export const codeBlock = ({ copy, language, danger = false, class: extra, ...props }: CodeBlockProps, ...children: Child[]) =>
  div(
    { class: 'min-w-0 overflow-hidden rounded-lg bg-neutral-800' },
    copy || language ? codeHeader(language, copy) : null,
    el(
      'pre',
      {
        ...props,
        class: ['min-w-0 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere', () => (read(danger) ? 'text-danger-400' : 'text-neutral-100'), extra],
      },
      ...children,
    ),
  )
