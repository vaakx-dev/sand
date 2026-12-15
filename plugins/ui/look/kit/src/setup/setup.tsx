import { read } from '@sand/reactive'
import { copyButton } from '../buttons/copy'
import { secondaryText, text } from '../heads/text'
import { layer } from '../layer'
import { withProps, content, type Child, type Props, type Value } from '../live'
import { spinner } from '../marks/marks'
import { stableGutter } from '../scroll/gutter'

export const bodyColumn = 'ui-page-column mx-auto w-full px-4 sm:px-6'
export const pageColumn = 'mx-auto w-full max-w-3xl'
export const pageBody = (props: Props<HTMLDivElement>, ...children: Child[]) =>
  withProps(props, ['min-h-0 flex-1 overflow-auto overscroll-contain'], attrs => (
    <div style={stableGutter} {...attrs}>
      <div className={`${bodyColumn} pt-4 pb-8 sm:pt-5 sm:pb-12`}>
        <div className="flex min-w-0 flex-col gap-5">{content(children)}</div>
      </div>
    </div>
  ))

export const sheetBody = (props: Props<HTMLDivElement>, ...children: Child[]) =>
  withProps(props, ['flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4'], attrs => (
    <div style={stableGutter} {...attrs}>
      {content(children)}
    </div>
  ))
export const sheetFoot = (...children: Child[]) => (
  <div
    data-part="sheet-foot"
    className="flex shrink-0 items-center justify-end gap-2 overflow-hidden border-t border-neutral-800 px-4 pt-3"
    style={{ ...stableGutter, paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
  >
    {content(children)}
  </div>
)
export const sheetStep = (body: Child, ...foot: Child[]) => (
  <div className="flex min-h-0 flex-1 flex-col">
    {sheetBody({}, body)}
    {foot.length > 0 && sheetFoot(...foot)}
  </div>
)

export const setupFrame = (...children: Child[]) => (
  <div className={`${layer.drawer} absolute inset-0 flex flex-col items-center overflow-auto bg-neutral-900 px-5 py-10 text-center`}>
    <span className="flex-1" />
    {content(children)}
    <span className="flex-1" />
  </div>
)
export const setupScreen = text('div', 'flex w-full flex-col items-center gap-6')
export const setupHeading = text('h1', 'min-w-0 text-xl font-semibold tracking-tight text-neutral-100')
export const setupNote = (note: Value<string>) => <div className="-mt-4">{secondaryText(note)}</div>
export const setupColumn = text('div', 'flex w-full max-w-sm flex-col gap-3 text-left')
export const setupFooter = text('div', 'flex w-full max-w-sm items-center justify-between gap-2')
export const deviceCode = (code: Value<string>) => (
  <div className="flex flex-wrap items-center gap-2">
    <span className="rounded-lg bg-neutral-800 px-4 py-2 font-mono text-xl font-medium text-neutral-100">{content(code)}</span>
    {copyButton({ text: () => read(code), label: 'Copy', size: 'md' })}
  </div>
)
export const waitingLine = (message: Child) => (
  <div role="status" className="flex items-center gap-2 text-xs text-neutral-500">
    {spinner()}
    <span>{content(message)}</span>
  </div>
)
