import { exactTime } from '@sand/util'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, span } from '@vaakx-dev/vrui'
import { lastChecked } from '../data/pool'
import type { UsageModel } from '../model'
import { agoText } from '../format'
import { offlineNotes } from './notices'

const refreshButton = ({ delayed, icon, iconButton, spinner }: Kit, model: UsageModel) => {
  const working = derive(() => model.busy.get() || model.checking.get())
  const label = 'Check limits and reload usage'
  return iconButton(
    { 'aria-label': label, title: label, disabled: working, onClick: model.reload },
    dynamicChild(delayed(working), waiting => (waiting ? spinner('md') : icon('reload', 'md'))),
  )
}

const checkedText = ({ metaLine }: Kit, model: UsageModel) => {
  const updated = derive(() => lastChecked(model.plans.get()))
  return span(
    { class: 'ui-section-meta ui-metric hidden shrink-0 text-neutral-500 sm:inline', title: () => (updated.get() ? exactTime(updated.get()) : '') },
    metaLine(() => {
      model.now.get()
      const at = updated.get()
      const failed = model.refreshFailed.get()
      if (at && failed) return `Checked ${agoText(at)} · refresh failed`
      if (at) return `Checked ${agoText(at)}`
      return failed ? 'Refresh failed' : ''
    }),
  )
}

export const headerRefresh = (kit: Kit, model: UsageModel) =>
  div({ class: 'flex shrink-0 items-center gap-2' }, checkedText(kit, model), refreshButton(kit, model))

export const noticesBar = (kit: Kit, model: UsageModel) =>
  dynamicChild(model.notices, notices =>
    notices.length
      ? div({ class: 'flex min-w-0 flex-col gap-1 px-1' }, offlineNotes(kit, notices, model.now))
      : null,
  )
