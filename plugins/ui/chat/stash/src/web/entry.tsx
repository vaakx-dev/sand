import { reactView, slot, When, Watch } from '@sand/web-client/web/contract'
import { prevent, sig } from '@sand/reactive'
import { stashRows, type ListParts } from './list'

export const stashEntry = (parts: ListParts) => {
  const { kit, entries, phone, frame } = parts
  const open = sig(false)
  const close = () => open.set(false)
  const heading = () => kit.sectionHeading(reactView(<span className="min-w-0 flex-1 truncate">Stash</span>))
  const rows = () => [heading(), reactView(stashRows(parts, close))]
  const sheet = () => (
    <span
      hidden={true}
      ref={node =>
        node
          ? (() =>
              frame()?.sheet({
                label: 'Stash',
                look: 'list',
                head: heading,
                body: () => <div className="min-h-0 overflow-y-auto px-2 pb-2">{slot(stashRows(parts, close))}</div>,
                onClose: close,
              }).close)()
          : undefined
      }
    />
  )
  const button = kit.plainButton(
    {
      title: 'Stash',
      'aria-label': 'Stash',
      class: 'relative inline-flex h-6 w-6 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-800 hover:text-neutral-100',
      ...kit.popupTrigger(() => open.get()),
      onMouseDown: prevent(),
      onClick: open.toggle(),
    },
    kit.icon('archive', 16),
    reactView(<span className="absolute -top-1 -right-1 text-xs leading-none tabular-nums text-neutral-400">{slot(() => String(entries.get().length))}</span>),
  )
  return (
    <Watch source={() => !entries.get().length}>
      {hiddenNow => (
        <div className="relative ml-auto flex shrink-0" hidden={hiddenNow}>
          {slot(button)}
          <When source={() => open.get() && entries.get().length > 0}>
            {() => (phone() ? sheet() : kit.popover(close, { class: 'right-0 bottom-full mb-2 max-h-80 w-80 overflow-y-auto *:first:pt-1.5' }, ...rows()))}
          </When>
        </div>
      )}
    </Watch>
  )
}
