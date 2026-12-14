import { Control } from './integrations/root'
import { mount } from './integrations/mount'
import { useSignal, type Sig } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'

export const subscribeSheet = (kit: Kit, link: Sig<string | undefined>): SheetSpec => ({
  label: 'Subscription link',
  title: 'Subscription link',
  body: () =>
    mount(
      <>
        <p className="text-sm text-neutral-400">
          Calendar apps on this computer or your own network can subscribe to this link and stay up to date. Anyone with the link can read the calendar.
        </p>
        <Link kit={kit} link={link} />
      </>,
    ),
})
function Link({ kit, link }: { kit: Kit; link: Sig<string | undefined> }) {
  const url = useSignal(link)
  return url ? (
    <div className="flex items-center gap-2">
      <Control build={() => kit.textInput({ value: url, readOnly: true, class: 'min-w-0 flex-1', 'aria-label': 'Link' })} />
      <Control build={() => kit.copyButton({ text: () => url, label: 'Copy link' })} />
    </div>
  ) : (
    <Control build={() => kit.loadingState({ text: 'Making the link…', flush: true })} />
  )
}
