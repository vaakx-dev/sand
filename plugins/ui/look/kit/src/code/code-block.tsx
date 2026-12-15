import { read, sig } from '@sand/reactive'
import { quietButton } from '../buttons/button'
import { copyButton } from '../buttons/copy'
import { withProps, content, live, type Child, type Props, type Value } from '../live'

type CodeBlock = Props<HTMLPreElement> & { copy?: () => string; language?: string; danger?: Value<boolean> }
export const codeBlock = ({ copy, language, danger = false, ...props }: CodeBlock, ...children: Child[]) => (
  <div className="min-w-0 overflow-hidden rounded-lg bg-neutral-800">
    {(copy || language) && (
      <div className="flex items-center justify-between gap-2 border-b border-neutral-700 px-3 py-1">
        <span className="ui-section-meta min-w-0 truncate font-mono text-neutral-400">{language}</span>
        {copy && copyButton({ text: copy, label: 'Copy', surface: 'raised', size: 'sm', disabled: () => !copy() })}
      </div>
    )}
    {withProps(
      props,
      ['min-w-0 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere', () => (read(danger) ? 'text-danger-400' : 'text-neutral-100')],
      attrs => (
        <pre {...attrs}>{content(children)}</pre>
      ),
    )}
  </div>
)

export const fold = ({ lines, chars = 0 }: { lines: Value<number>; chars?: Value<number> }, ...children: Child[]) => {
  const open = sig(false)
  return live(() => {
    const long = read(lines) > 12 || read(chars) > 1440
    const clipped = long && !open.get()
    const label = open.get() ? 'Show less' : read(lines) > 12 ? `Show all ${read(lines)} lines` : 'Show all'
    return (
      <div>
        <div className={clipped ? 'max-h-48 overflow-hidden' : ''} style={{ maskImage: clipped ? 'linear-gradient(#000 55%, transparent)' : undefined }}>
          {content(children)}
        </div>
        {long && quietButton({ size: 'sm', onClick: open.toggle() }, label)}
      </div>
    )
  })
}
