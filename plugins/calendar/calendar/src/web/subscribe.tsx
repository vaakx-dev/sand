import { useSignal, type Sig } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'

export const subscribeSheet = (kit: Kit, link: Sig<string | Error | undefined>): SheetSpec => ({
  label: 'Subscription link',
  title: 'Subscription link',
  body: () => (
    <>
      <p className="text-sm text-neutral-400">
        Calendar apps on this computer or your own network can subscribe to this link and stay up to date. Anyone with the link can read the calendar.
      </p>
      <Link kit={kit} link={link} />
    </>
  ),
})
function Link({ kit, link }: { kit: Kit; link: Sig<string | Error | undefined> }) {
  const url = useSignal(link)
  if (url instanceof Error) return kit.errorText(url.message)
  return url ? (
    <div className="flex items-center gap-2">
      {kit.textInput({ value: url, readOnly: true, class: 'min-w-0 flex-1', 'aria-label': 'Link' })}
      {kit.copyButton({ text: () => url, label: 'Copy link' })}
    </div>
  ) : (
    kit.loadingState({ text: 'Making the link…', flush: true })
  )
}
