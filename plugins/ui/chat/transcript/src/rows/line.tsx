import type { Kit, ContextMenu } from '@sand/ui-kit/contract'
import { slot, menuTarget } from '@sand/web-client/web/contract'
import { read, useComputed, type ReactiveValue } from '@sand/reactive'
import type { HybridContent as Child } from '@sand/ui'
import { actionRow } from './row'

type MaybeReactive<T> = T | ReactiveValue<T>

export type StepState = 'done' | 'failed' | 'running'

export interface StepLineProps {
  mark: Child
  label: Child
  title?: MaybeReactive<string>
  meta?: Child
  actions?: Child
  expanded: MaybeReactive<boolean>
  onToggle(): void
  headProps?: ReturnType<ContextMenu['target']>
  item?: string
}

const marks: Record<StepState, (kit: Kit, name?: string) => Child> = {
  done: ({ icon }, name = 'check') => <span className="inline-flex text-neutral-500">{slot(icon(name, 'xs'))}</span>,
  failed: ({ icon }, name = 'x') => <span className="inline-flex text-danger-400">{slot(icon(name, 'xs'))}</span>,
  running: ({ spinner }) => spinner('xs'),
}

export const stepMark = (kit: Kit, state: StepState, name?: string) => marks[state](kit, name)

export const stepBody = (...content: Child[]) => <div className="mt-1 mb-3 min-w-0 text-xs sm:pl-5">{slot(content)}</div>

function StepButton({ mark, label, title = '', meta, expanded, onToggle }: StepLineProps) {
  const open = useComputed(() => read(expanded))
  const tooltip = useComputed(() => read(title))
  return (
    <button
      type="button"
      aria-expanded={open}
      className="ui-pill flex min-h-6 w-full min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-sm text-neutral-400 outline-none transition-colors hover:text-neutral-100 aria-expanded:text-neutral-100"
      title={tooltip}
      onClick={onToggle}
    >
      <span className="inline-flex w-3 shrink-0 justify-center">{slot(mark)}</span>
      <span className="flex min-w-0 items-baseline gap-2">{slot(label)}</span>
      {slot(meta)}
    </button>
  )
}

export const stepLine = (props: StepLineProps, ...body: Child[]) => (
  <div className="group" data-item={props.item}>
    <div ref={props.headProps && menuTarget(props.headProps)} className="flex min-h-6 items-center gap-1">
      <StepButton {...props} />
      {props.actions && actionRow({ shownOnTouch: () => read(props.expanded), space: 'freed' }, props.actions)}
    </div>
    {slot(body)}
  </div>
)
