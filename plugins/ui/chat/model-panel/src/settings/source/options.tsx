import type { SourceInfo } from '@sand/accounts/contract'
import { ago } from '@sand/util'
import { slot } from '@sand/web-client/web/contract'
import { clock, sig } from '@sand/reactive'
import type { Page } from '../page'

const checkedText = (at: number | undefined, now: number) => {
  if (!at) return 'Not checked yet'
  const since = ago(Math.min(at, now))
  return since === 'now' ? 'Checked just now' : `Checked ${since} ago`
}

const refreshLine = (page: Page, source: () => SourceInfo) => {
  const { errorText, icon, quietButton } = page.ctx.kit
  const busy = sig(false)
  const now = clock(30_000)
  const refresh = async () => {
    busy.set(true)
    await page.run(() => page.catalog.refresh(source().id))
    busy.set(false)
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
      <span className="text-xs text-neutral-500">{slot(() => checkedText(source().checked, now.get()))}</span>
      <div className="min-w-0 flex-1">{slot(errorText(() => source().error ?? ''))}</div>
      {slot(quietButton({ size: 'sm', disabled: () => busy.get(), onClick: () => void refresh() }, icon('reload', 14), () => (busy.get() ? 'Checking…' : 'Check now')))}
    </div>
  )
}

export const optionsSection = (page: Page, source: () => SourceInfo) => {
  const { settingsRow, settingsSection, toggleSwitch } = page.ctx.kit
  const show = () => source().newModels === 'show'
  return (
    <div className="flex flex-col gap-2">
      {slot(
        settingsSection(
          {},
          settingsRow(
            { title: 'Show new models automatically' },
            toggleSwitch({
              on: show,
              'aria-label': 'Show new models automatically',
              onClick: () => void page.run(() => page.catalog.showNew(source().id, !show())),
            }),
          ),
        ),
      )}
      {slot(refreshLine(page, source))}
    </div>
  )
}
