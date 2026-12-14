import { slot, reactView, Watch } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { RowActions } from './account-menu'
import type { AddAccount } from './add/account'
import { localSection } from './local'
import type { PlanSheets } from './plan'
import { remoteSection } from './remote'
import type { LoginControl } from './state'

interface PageParts {
  control: LoginControl
  add: AddAccount
  actions: RowActions
  plans: PlanSheets
}

const sections = (kit: Kit, { control, add, actions, plans }: PageParts) =>
  reactView(
    <div className="flex flex-col gap-6">
      {slot(localSection(kit, { control, actions, plans, add: () => add.open() }))}
      {slot(remoteSection(kit, control))}
    </div>,
  )

export const accountsPage = (kit: Kit, parts: PageParts) => {
  const { errorState } = kit
  const { control } = parts
  void control.load()
  return reactView(
    <Watch source={control.unavailable}>
      {message => (message ? errorState({ text: `Couldn't load your accounts: ${message}`, retry: () => void control.load() }) : sections(kit, parts))}
    </Watch>,
  )
}
